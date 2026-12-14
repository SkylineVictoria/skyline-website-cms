import { useEffect, useState } from "react";
import { intakeKey, openIntakes, type OpenIntake } from "@/pages/agency/lib/intakes";
import { supabase } from "@/pages/admin/lib/supabase";
import SearchableSelect from "@/components/ui/SearchableSelect";

export const NO_INTAKES_MESSAGE = "This course has no start dates open at the moment, so the application cannot be submitted for it yet. Contact admissions, or choose another course.";
export const FALLBACK_MESSAGE = "No start dates are published for this course yet: choose the month you would like to start. Admissions will confirm the date.";
/** The dropdown value of "+ Add new intake…" (RTO Managers only); never a stored answer. */
export const ADD_INTAKE_VALUE = "__add_intake__";

const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });
/** What the dropdown shows: the intake's start and end dates ("19 Jan 2027 – 9 Nov 2029"); a fallback month keeps its month name. */
const intakeDates = (i: OpenIntake) => (i.fallback || !i.startDate ? i.display : i.endDate ? `${day(i.startDate)} – ${day(i.endDate)}` : `Starts ${day(i.startDate)}`);

interface WeekSlot { weekday: number; start: string; end: string; type: string | null }
const DAY = ["", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday"];
const monthLabel = (k: string) => new Date(`${k}-01T00:00:00Z`).toLocaleDateString("en-AU", { month: "long", year: "numeric", timeZone: "UTC" });
const SHORT = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const hm = (t: string) => t.slice(0, 5).replace(/^0/, "");
/** START-CARDS (owner 2026-12-10): a card's weekly days and times in one line ("Mon–Fri 7:00–11:00"; runs of days joined, other days listed). */
function weekSummary(slots: WeekSlot[] | undefined): string {
  if (!slots?.length) return "class times confirmed when you are placed in a class";
  const byTime = new Map<string, number[]>();
  for (const x of slots) { const k = `${hm(x.start)}–${hm(x.end)}`; byTime.set(k, [...(byTime.get(k) ?? []), x.weekday]); }
  return [...byTime.entries()].map(([time, days]) => {
    const d = [...new Set(days)].sort((a, b) => a - b); const runs: string[] = [];
    for (let i = 0; i < d.length;) { let j = i; while (j + 1 < d.length && d[j + 1] === d[j] + 1) j++; runs.push(j - i >= 2 ? `${SHORT[d[i]]}–${SHORT[d[j]]}` : d.slice(i, j + 1).map((n) => SHORT[n]).join(", ")); i = j + 1; }
    return `${runs.join(", ")} ${time}`;
  }).join(" · ");
}
const plusMonths = (k: string, n: number) => { const [y, m] = k.split("-").map(Number); const d = new Date(Date.UTC(y, m - 1 + n, 1)); return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`; };

/**
 * The start-date calendar (replaces the intake dropdown once CoE or VoE is chosen): the coming year month by month. Each month lists the dates the student
 * can start, with the unit that starts, and below them the weekly timetable (days and times) so the student can check the timing suits them. The only
 * choice is the start date. Intake names are never shown.
 */
// WEEKLY-HOURS-ONLY (owner 2026-12-12: "We need hours not schedule"): the form shows the hours a week (CoE 20, VoE the course's hours); class
// days and times only when the student's class (batch) already has them, else "Class times are confirmed when you are placed in a class".
// rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): hours a week shown; class times only from an existing batch; no configurable value.
// PREREQ-START-SHOWN (owner 2026-12-14: "Still see 15 feb u can't show"): a start whose student begins with a PreReq batch and that has no Regular
// batch yet shows the PreReq start as its date (filed under that month), with the Regular start after it.
// rule-policy: technical prereq-start-shown 2026-12-14 owner (PREREQ-START-SHOWN): display only; the runs and batches come from the database. No configurable value.
function StartCalendar({ options, value, onPick, disabled, keyOf, hours, prereqStart }: { options: OpenIntake[]; value: string; onPick: (o: OpenIntake) => void; disabled?: boolean; keyOf: (o: OpenIntake) => string; hours?: number | null;
  prereqStart?: (o: OpenIntake) => string | null }) {
  const [patterns, setPatterns] = useState<Record<string, WeekSlot[]> | null>(null);
  const ids = [...new Set(options.map((o) => o.id).filter((x): x is string => !!x))];
  const idsKey = ids.join(",");
  useEffect(() => {
    if (!ids.length) { setPatterns({}); return; }
    let live = true;
    void supabase.rpc("intake_week_pattern", { p_intakes: ids }).then(({ data }) => { if (live) setPatterns((data ?? {}) as Record<string, WeekSlot[]>); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload when the set of intakes changes
  }, [idsKey]);
  const dated = options.filter((o) => o.joinDate || o.startDate).map((o) => { const regular = (o.joinDate ?? o.startDate) as string; const pre = prereqStart?.(o) ?? null; return { o, date: pre ?? regular, regular, pre }; })
    .sort((x, y) => x.date.localeCompare(y.date) || x.regular.localeCompare(y.regular))
    // each PreReq start once (owner 2026-12-14: "show 18th dec and next prereq dates"): with the earliest Regular start after it
    .filter((x, i, all) => !x.pre || all.findIndex((y) => y.pre === x.pre && y.o.studyLoad === x.o.studyLoad) === i);
  // PREREQ-NEXT-THREE (owner 2026-12-14: "U can show next 3 start dates and let agent student or staff pick one"): the next three PreReq
  // starts are offered (and a saved one later than those stays shown).
  // rule-policy: technical prereq-next-three 2026-12-14 owner (PREREQ-NEXT-THREE): three PreReq start cards; no configurable value.
  const preShown = new Set(dated.filter((x) => x.pre).slice(0, 3).map((x) => x.pre));
  const datedShown = dated.filter((x) => !x.pre || preShown.has(x.pre) || keyOf(x.o) === value);
  if (datedShown.length === 0) return <p className="text-sm text-foreground-500">No start dates are published for this study type yet.</p>;
  const first = datedShown[0].date.slice(0, 7);
  const lastMonth = datedShown.reduce((m, x) => (x.date.slice(0, 7) > m ? x.date.slice(0, 7) : m), first);
  // no empty months after the last start shown
  const months = Array.from({ length: 12 }, (_, i) => plusMonths(first, i)).filter((m) => m <= lastMonth);
  return (
    <div className="max-h-[32rem] space-y-4 overflow-y-auto rounded-lg border border-background-200 bg-background-50 p-3" data-testid="intake-calendar">
      {hours ? <p className="text-sm font-semibold text-foreground-800" data-testid="intake-hours-a-week">{hours} hours a week</p> : null}
      {patterns && !Object.values(patterns).some((x) => x.length) ? <p className="text-xs text-foreground-600" data-testid="intake-times-later">Class times are confirmed when you are placed in a class.</p> : null}
      {months.map((m) => {
        const starts = datedShown.filter((d) => d.date.slice(0, 7) === m);
        // START-CARDS (owner 2026-12-10): two intakes starting the same day show what differs (end date or "Ongoing", days and times).
        const sameDay = new Map<string, number>(); for (const { date } of starts) sameDay.set(date, (sameDay.get(date) ?? 0) + 1);
        // One weekly table per distinct pattern in the month, with the start dates it applies to.
        const groups = new Map<string, { slots: WeekSlot[]; dates: string[] }>();
        // PREREQ-NO-DAYS (owner 2026-12-14: "Don't show days for batch because it's possible prereq has diff days than regular and also batch is
        // not there yet"): a PreReq-first start shows no weekly timetable or days.
        // rule-policy: technical prereq-no-days 2026-12-14 owner (PREREQ-NO-DAYS): display only; no configurable value.
        for (const { o, date, pre } of starts) {
          if (pre) continue;
          const slots = (o.id && patterns?.[o.id]) || [];
          const k = JSON.stringify(slots.map((x) => [x.weekday, x.start, x.end]));
          const g = groups.get(k) ?? { slots, dates: [] };
          g.dates.push(day(date)); groups.set(k, g);
        }
        return (
          <section key={m} aria-label={monthLabel(m)}>
            <h4 className="mb-1.5 text-sm font-semibold text-foreground-800">{monthLabel(m)}</h4>
            {starts.length === 0 ? <p className="text-xs text-foreground-400">No start dates this month.</p> : (
              <>
                <div className="grid gap-2 sm:grid-cols-2" role="radiogroup" aria-label={`Start dates in ${monthLabel(m)}`}>
                  {starts.map(({ o, date, regular, pre }) => {
                    const on = keyOf(o) === value;
                    return (
                      <button key={keyOf(o)} type="button" role="radio" aria-checked={on} disabled={disabled} onClick={() => onPick(o)}
                        className={`rounded-lg border-2 px-3 py-2 text-left text-sm ${on ? "border-primary-600 bg-primary-50 text-primary-900" : "border-background-300 bg-background-50 hover:border-primary-400"}`}>
                        <span className="block font-semibold">{day(date)}</span>
                        {/* // rule-policy: technical prereq-no-days 2026-12-14 owner (PREREQ-NO-DAYS): display only; no configurable value. */}
                        {pre ? <span className="block text-xs text-foreground-600" data-testid="intake-card-prereq">PreReq units first · Regular classes from {day(regular)} · class days are confirmed when the student is placed</span> : null}
                        <span className={`block text-xs text-foreground-600 ${pre ? "hidden" : ""}`}>{o.firstDay ? "Day one of the course" : [o.unitCode, o.unitName].filter(Boolean).join(" ") || "Next unit"}{o.prereqFirst ? " · missed prerequisites first" : ""}</span>
                        {!pre && (sameDay.get(date) ?? 0) > 1 ? <span className="mt-1 block text-xs text-foreground-700" data-testid="intake-card-differs">
                          {o.endDate ? `Ends ${day(o.endDate)}` : "Ongoing (no set end date)"} · {weekSummary((o.id && patterns?.[o.id]) || undefined)}</span> : null}
                      </button>
                    );
                  })}
                </div>
                {[...groups.values()].map((g, i) => g.slots.length === 0 ? null : (
                  <div key={i} className="mt-2 overflow-x-auto">
                    <p className="mb-1 text-xs text-foreground-500">Weekly timetable{groups.size > 1 ? ` for the start on ${g.dates.join(", ")}` : ""}</p>
                    <table className="w-full min-w-[18rem] border-collapse text-left text-xs">
                      <thead><tr className="text-foreground-500"><th className="border-b border-background-200 py-1 pr-3 font-medium">Day</th><th className="border-b border-background-200 py-1 pr-3 font-medium">Time</th><th className="border-b border-background-200 py-1 font-medium">Class</th></tr></thead>
                      <tbody>
                        {g.slots.map((x, j) => (
                          <tr key={j} className="text-foreground-700"><td className="border-b border-background-100 py-1 pr-3">{DAY[x.weekday] ?? ""}</td><td className="border-b border-background-100 py-1 pr-3">{x.start} – {x.end}</td><td className="border-b border-background-100 py-1 capitalize">{x.type ?? ""}</td></tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                ))}
              </>
            )}
          </section>
        );
      })}
    </div>
  );
}

const UPCOMING_STARTS = 3;
const fallbackOnly = (list: OpenIntake[]) => list.length > 0 && list.every((i) => i.fallback);
const LOAD_LABEL = { coe: "CoE", voe: "VoE" } as const;

/**
 * The intake dropdown of the enrolment form (INT-01): the open intakes of the chosen course, loaded from the database, or, for a
 * course without published intakes, the start months the database offers instead (so enrolment never stops). Without a course it is
 * disabled; changing the course is the parent's job (it clears the value). `value` is `intakeKey(intakeId, label)`; `onChange` gets the
 * chosen entry (or null); `onLoaded` the list, so the parent can block the step when it is empty. An RTO Manager (`canAdd`) also gets
 * "+ Add new intake…" at the foot of the list and in the no-intakes message (`onAdd`); `reloadToken` re-reads the list after one is added.
 */
/** BATCH-FULL-PREREQ-HOLD 3 (owner, 2026-12-07: "when there are more than 1 regular batches give option to student or agent to select batch based on
 * free slots"): a Regular batch running from the chosen start (course_batch_choices), with its weekly times and seats left. */
interface BatchChoice { id: string; name: string; first: boolean; seatsLeft: number | null; week: { weekday: number; start: string; end: string }[] }
const SHORT_DAY = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const weekLine = (w: BatchChoice["week"]) => [...new Set(w.map((x) => x.weekday))].sort((a, b) => a - b)
  .map((d) => `${SHORT_DAY[d] ?? d} ${[...new Set(w.filter((x) => x.weekday === d).map((x) => `${x.start}–${x.end}`))].join(", ")}`).join(" · ");

function BatchPick({ id, courseId, load, join, value, onPick, disabled }: { id: string; courseId: string; load: "coe" | "voe"; join: string; value: string; onPick: (id: string) => void; disabled?: boolean }) {
  const [list, setList] = useState<BatchChoice[] | null>(null);
  useEffect(() => {
    let live = true;
    setList(null);
    void supabase.rpc("course_batch_choices", { p_course: courseId, p_load: load, p_join: join }).then(({ data, error: e }) => { if (live) setList(e ? [] : ((data ?? []) as BatchChoice[])); });
    return () => { live = false; };
  }, [courseId, load, join]);
  // a choice saved for another start, or a batch now full, is cleared
  useEffect(() => {
    if (!list || !value) return;
    const b = list.find((x) => x.id === value);
    if (!b || b.seatsLeft === 0) onPick("");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the list or the choice changes
  }, [list, value]);
  // rule-policy: technical batch-full-prereq-hold 2026-12-07 owner (BATCH-FULL-PREREQ-HOLD): the batch is asked only when more than one Regular batch runs from the start; a full one can't be picked; staff confirm the seat at Enrol in batch. No configurable value.
  if (!list || list.length < 2) return null;
  return <fieldset className="mt-2 rounded-lg border border-background-200 p-2.5" data-testid="intake-batch-choice">
    <legend className="px-1 text-xs font-medium text-foreground-700">Class group <span className="font-normal text-foreground-500">(more than one runs from this date: pick the timetable that suits you)</span></legend>
    <div className="grid gap-1.5">{list.map((b) => {
      const isFull = b.seatsLeft === 0;
      return <label key={b.id} className={`flex items-start gap-2 rounded-md border-2 px-2.5 py-2 text-sm ${value === b.id ? "border-primary-500 bg-primary-50" : "border-background-200"} ${isFull || disabled ? "cursor-not-allowed opacity-60" : "cursor-pointer hover:border-primary-200"}`}>
        <input type="radio" name={`${id}-batch`} checked={value === b.id} disabled={isFull || disabled} onChange={() => onPick(b.id)} className="mt-1 accent-primary-600" />
        <span className="min-w-0 flex-1"><b className="block text-foreground-950">{b.name}</b><span className="block text-xs text-foreground-600">{weekLine(b.week)}</span></span>
        <span className={`shrink-0 rounded-full px-2 py-0.5 text-[11px] font-semibold ${isFull ? "bg-red-100 text-red-800" : "bg-green-100 text-green-800"}`}>{isFull ? "Full" : b.seatsLeft === null ? "Seats free" : `${b.seatsLeft} seat${b.seatsLeft === 1 ? "" : "s"} left`}</span>
      </label>;
    })}</div>
    <p className="mt-1.5 text-[11px] text-foreground-500">Admissions confirm the seat when you are enrolled. With PreReq units, you start the class group once they are completed.</p>
  </fieldset>;
}

/** A PreReq batch run the student can start with (course_prereq_options). */
interface PrereqRun { studyLoad: "coe" | "voe"; date: string; end: string; units: string }

// rule-policy: technical prereq-auto 2026-12-11 owner (PREREQ-AUTO): the start date is asked; the PreReq run ending just before it is set from it; no configurable value.
export default function IntakeSelect({ id, courseId, value, onChange, onLoaded, error, disabled, className, canAdd = false, onAdd, reloadToken = 0, defaultLoad, onlyLoad, prereqValue, onPrereq, batchValue = "", onBatch }: {
  id: string; courseId: string | null; value: string; onChange: (intake: OpenIntake | null) => void;
  onLoaded?: (intakes: OpenIntake[]) => void; error?: string; disabled?: boolean; className: string;
  canAdd?: boolean; onAdd?: () => void; reloadToken?: number;
  /** CoE or VoE chosen to start with (an international student: CoE, owner 2026-11-25); still changeable. */
  defaultLoad?: "coe" | "voe";
  /** The only kind this student can take (owner, 2026-11-26): international = CoE, domestic = VoE; the other is greyed out. */
  onlyLoad?: "coe" | "voe";
  /** JOIN-FROM-BATCHES (owner 2026-12-01): the chosen PreReq batch start ("" for none) and its setter; with a PreReq batch it is chosen first. */
  prereqValue?: string; onPrereq?: (date: string) => void;
  /** BATCH-FULL-PREREQ-HOLD 3: the Regular batch picked ("" for none) and its setter; asked only when more than one runs from the start. */
  batchValue?: string; onBatch?: (batchId: string) => void;
}) {
  const [prereqRuns, setPrereqRuns] = useState<PrereqRun[]>([]);
  useEffect(() => {
    if (!courseId || !onPrereq) { setPrereqRuns([]); return; }
    let live = true;
    void supabase.rpc("course_prereq_options", { p_course: courseId }).then(({ data, error: e }) => { if (live) setPrereqRuns(e ? [] : ((data ?? []) as PrereqRun[])); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the course changes
  }, [courseId]);
  const [weekHoursMap, setWeekHoursMap] = useState<Record<string, number | null>>({});
  useEffect(() => {
    if (!courseId) { setWeekHoursMap({}); return; }
    let live = true;
    // rule-policy: technical weekly-hours-only 2026-12-12 owner (WEEKLY-HOURS-ONLY): the hours a week of each study type, shown on the start calendar; no configurable value.
    void Promise.all((["coe", "voe"] as const).map((l) => supabase.rpc("course_weekly_hours", { p_course: courseId, p_side: l }).then(({ data, error: e }) => [l, e || data == null ? null : Number(data)] as const)))
      .then((pairs) => { if (live) setWeekHoursMap(Object.fromEntries(pairs)); });
    return () => { live = false; };
  }, [courseId]);
  const [pickedLoad, setPickedLoad] = useState<"coe" | "voe" | null>(null);
  const [state, setState] = useState<{ course: string; intakes: OpenIntake[] | null; failed: string }>({ course: "", intakes: null, failed: "" });
  useEffect(() => {
    if (!courseId) { setState({ course: "", intakes: null, failed: "" }); return; }
    let live = true;
    setPickedLoad(null);
    setState({ course: courseId, intakes: null, failed: "" });
    openIntakes(courseId).then((list) => { if (live) { setState({ course: courseId, intakes: list, failed: "" }); onLoaded?.(list); } })
      .catch((e: Error) => { if (live) setState({ course: courseId, intakes: null, failed: e.message }); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- reload only when the course changes or an intake was added
  }, [courseId, reloadToken]);
  const intakes = state.intakes ?? [];
  const loading = Boolean(courseId) && state.intakes === null && !state.failed;
  const none = Boolean(courseId) && state.intakes !== null && intakes.length === 0;
  const fallback = intakes.length > 0 && intakes.every((i) => i.fallback);
  const keyOf = (i: OpenIntake) => intakeKey(i.id, i.display, i.joinDate);
  // Course first, then CoE or VoE (only asked when the course has both), then the next three starts of that kind.
  const loadsOffered = (["coe", "voe"] as const).filter((l) => intakes.some((i) => !i.fallback && i.studyLoad === l));
  const selected = intakes.find((i) => keyOf(i) === value);
  // CoE or VoE is asked (chosen to start with only for an international student: CoE); a kind with no intake is shown but cannot be picked.
  const load = onlyLoad ? (loadsOffered.includes(onlyLoad) ? onlyLoad : null)
    : pickedLoad ?? selected?.studyLoad ?? (defaultLoad && loadsOffered.includes(defaultLoad) ? defaultLoad : null);
  const weekHoursFor = load ? weekHoursMap[load] ?? null : null;
  // A start of the other kind saved earlier (before the residency answer) is cleared.
  useEffect(() => {
    if (onlyLoad && selected?.studyLoad && selected.studyLoad !== onlyLoad) onChange(null);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the kind or the chosen start changes
  }, [onlyLoad, selected?.studyLoad]);
  const needsLoad = loadsOffered.length > 0 && !load;
  // JOIN-FROM-BATCHES: with a PreReq batch on this side, the Regular starts are those after a PreReq run ends.
  const runs = load && onPrereq ? prereqRuns.filter((r) => r.studyLoad === load) : [];
  // PREREQ-AUTO (owner 2026-12-11: "its not taking prereq and thats why its stuck cant we just assign prereq batch just before this"): the student
  // picks only the start date; the PreReq run is the one that ends last before it, set automatically. A start with no run ending before it is not offered.
  // rule-policy: technical prereq-auto 2026-12-11 owner (PREREQ-AUTO): the PreReq is the run ending just before the start date; no configurable value.
  const fitFor = (i: OpenIntake) => runs.filter((r) => r.end < (i.joinDate ?? i.startDate))
    .sort((a, b) => b.end.localeCompare(a.end) || b.date.localeCompare(a.date))[0];
  const pre = runs.find((r) => r.date === prereqValue);
  const afterPre = (i: OpenIntake) => runs.length === 0 || Boolean(fitFor(i));
  // PREREQ-START-SHOWN: which Regular starts have a Regular batch running from them (course_batch_choices); the others show their PreReq start.
  const [withBatch, setWithBatch] = useState<Record<string, boolean>>({});
  const joinsKey = load && courseId && runs.length ? [...new Set(intakes.filter((i) => i.studyLoad === load).map((i) => i.joinDate ?? i.startDate).filter(Boolean))].sort().join(",") : "";
  useEffect(() => {
    if (!joinsKey || !courseId || !load) { setWithBatch({}); return; }
    let live = true;
    const joins = joinsKey.split(",");
    void Promise.all(joins.map((j) => supabase.rpc("course_batch_choices", { p_course: courseId, p_load: load, p_join: j })
      .then(({ data, error: e }) => [j, !e && Array.isArray(data) && data.length > 0] as const)))
      .then((pairs) => { if (live) setWithBatch(Object.fromEntries(pairs)); });
    return () => { live = false; };
  }, [joinsKey, courseId, load]);
  const prereqStart = (i: OpenIntake) => { const j = i.joinDate ?? i.startDate; if (!j || withBatch[j] !== false) return null; return fitFor(i)?.date ?? null; };
  const pick = (i: OpenIntake | null) => { onChange(i); if (onPrereq) onPrereq(i ? fitFor(i)?.date ?? "" : ""); };
  // A saved start keeps its PreReq in step (a draft saved with a PreReq after its start is corrected, or the start cleared when no run fits).
  useEffect(() => {
    if (!onPrereq || !selected || runs.length === 0) return;
    const fit = fitFor(selected);
    if (!fit) { onChange(null); onPrereq(""); } else if (fit.date !== prereqValue) onPrereq(fit.date);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the start, the runs or the saved PreReq change
  }, [selected ? keyOf(selected) : "", runs.length, prereqValue]);
  const shown = (() => {
    if (fallbackOnly(intakes) || loadsOffered.length === 0) return intakes;
    if (!load) return [];
    const ofLoad = intakes.filter((i) => i.studyLoad === load && afterPre(i)).sort((a, b) => (a.joinDate ?? a.startDate).localeCompare(b.joinDate ?? b.startDate));
    // The next three starts of EACH intake of that kind (a course can have several running at once).
    const perIntake = new Map<string, number>();
    const top = ofLoad.filter((i) => { const k = i.id ?? i.name; const n = perIntake.get(k) ?? 0; perIntake.set(k, n + 1); return n < UPCOMING_STARTS; });
    return selected && ofLoad.includes(selected) && !top.includes(selected) ? [...top, selected] : top;
  })();
  // With CoE or VoE chosen the start date is picked on the calendar (month by month, with the weekly timetable) instead of a dropdown.
  const calendarMode = loadsOffered.length > 0 && !fallbackOnly(intakes);
  const addable = canAdd && Boolean(courseId) && !loading && !state.failed && Boolean(onAdd);
  const onlyMissing = Boolean(onlyLoad && loadsOffered.length > 0 && !loadsOffered.includes(onlyLoad!));
  const help = state.failed || (onlyMissing ? `No ${LOAD_LABEL[onlyLoad!]} intake is open for this course for ${onlyLoad === "coe" ? "student visa holders" : "this student (VoE)"}. Contact admissions.` : none ? NO_INTAKES_MESSAGE : fallback ? FALLBACK_MESSAGE : calendarMode ? (needsLoad ? "Select the intake to see the start dates." : "Pick the date you want to start. Check the weekly timetable under each month to make sure the times suit you.") : courseId ? "The next three start dates of each intake are shown; each is when the student can start: the next units of the class running now, or day one of the next intake. Any prerequisite units missed are done first." : "The start dates of the course you choose are listed here.");
  return (
    <div>
      {loadsOffered.length > 0 && !fallbackOnly(intakes) ? (
        <div className="mb-2" role="radiogroup" aria-label="CoE or VoE" data-testid="intake-load">
          {/* INTAKE-WORDING (owner 2026-12-11: "CoE: change the name to select intake and give options"): Select intake, CoE intake / VoE intake. */}
          <p className="mb-1 text-xs font-medium text-foreground-700">Select intake</p>
          <div className="grid grid-cols-2 gap-2">
            {(["coe", "voe"] as const).map((l) => (
              <button key={l} type="button" role="radio" aria-checked={load === l} disabled={disabled || !loadsOffered.includes(l) || (onlyLoad !== undefined && l !== onlyLoad)}
                title={onlyLoad && l !== onlyLoad ? (onlyLoad === "coe" ? "Student visa holders study on a CoE" : "Australian / NZ citizens, permanent residents and other visa holders study on a VoE") : loadsOffered.includes(l) ? undefined : `No ${LOAD_LABEL[l]} intake is open for this course`}
                onClick={() => { if (l !== load && prereqValue) onPrereq?.(""); setPickedLoad(l); if (selected && selected.studyLoad !== l) onChange(null); }}
                className={`rounded-lg border-2 px-3 py-2 text-left text-sm disabled:cursor-not-allowed disabled:opacity-50 ${load === l ? "border-primary-600 bg-primary-50 font-semibold text-primary-900" : "border-background-300 hover:border-primary-400"}`}>
                {LOAD_LABEL[l]} intake{onlyLoad && l !== onlyLoad ? " · not for this student" : loadsOffered.includes(l) ? "" : " · no intake open"}
              </button>
            ))}
          </div>
        </div>
      ) : null}
      {calendarMode ? (needsLoad ? null : load ? <StartCalendar options={intakes.filter((i) => i.studyLoad === load && afterPre(i))} value={value} disabled={disabled} keyOf={keyOf} onPick={(o) => pick(o)} hours={weekHoursFor} prereqStart={prereqStart} /> : null) : <SearchableSelect id={id} value={shown.some((i) => keyOf(i) === value) ? value : ""} disabled={disabled || !courseId || loading || needsLoad || (none && !addable)} aria-invalid={Boolean(error) || none}
        aria-describedby={`${id}-help`} className={className} data-testid="intake-select"
        onChange={(e) => { if (e.target.value === ADD_INTAKE_VALUE) { onAdd?.(); return; } pick(intakes.find((i) => keyOf(i) === e.target.value) ?? null); }}>
        <option value="">{!courseId ? "Choose the course first" : loading ? "Loading intakes…" : none ? "No open intakes" : needsLoad ? "Select the intake first" : fallback ? "Select a start month" : "Select a start date"}</option>
        {(() => {
          const optionOf = (intake: OpenIntake) => <option key={keyOf(intake)} value={keyOf(intake)}>{intake.option ?? `${intakeDates(intake)}${intake.running ? " (running now)" : ""}`}</option>;
          const groups = [...new Set(shown.map((i) => i.id ?? i.name))];
          if (groups.length < 2) return shown.map(optionOf);
          return groups.map((g) => { const list = shown.filter((i) => (i.id ?? i.name) === g); return <optgroup key={g} label={list[0].name}>{list.map(optionOf)}</optgroup>; });
        })()}
        {addable ? <option value={ADD_INTAKE_VALUE} data-testid="intake-add-option">+ Add new intake…</option> : null}
      </SearchableSelect>}
      {runs.length > 0 && !fallbackOnly(intakes) ? (
        <p className="mt-1.5 text-xs text-foreground-600" data-testid="intake-prereq">
          {pre && selected ? <>PreReq batch: <span className="font-semibold">{day(pre.date)} – {day(pre.end)}</span> · {pre.units}. Set for you: it ends just before the start date.</>
            : "This course starts with its PreReq units. Pick the start date: the PreReq batch that ends just before it is set for you."}
        </p>
      ) : null}
      {onBatch && courseId && calendarMode && selected && load && (selected.joinDate ?? selected.startDate) ? <BatchPick id={id} courseId={courseId} load={load} join={(selected.joinDate ?? selected.startDate) as string} value={batchValue} onPick={onBatch} disabled={disabled} /> : null}
      <p id={`${id}-help`} className={`mt-1 text-xs ${none || state.failed ? "text-primary-700" : "text-foreground-500"}`} role={none || state.failed ? "alert" : undefined} data-testid="intake-help">
        {help}
        {none && addable ? <> <button type="button" onClick={onAdd} className="font-semibold text-primary-700 underline underline-offset-2" data-testid="intake-add-button">Add new intake</button></> : null}
      </p>
    </div>
  );
}
