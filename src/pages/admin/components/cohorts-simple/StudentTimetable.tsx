// STUDENT-TIMETABLE-FROM-BATCH (owner 2026-12-17: "On click of student we should open student timetable allow change to prereq and regular
// batch from here too", then "replace this view with room trainer one so easily seen whats allocated" with the batch's Timetable tab): the
// student's own timetable laid out as a batch's: a card per batch (PreReq, then Regular) with its dates, trainer, room and Move; the week of
// the student's own classes (only the runs of their units, on their dates) with time, unit, trainer and room; then their units.
// rule-policy: technical student-timetable-from-batch 2026-12-17 owner (STUDENT-TIMETABLE-FROM-BATCH): layout only; student_timeline, batch_drawer and the Move drawer; no configurable value.
import { useCallback, useEffect, useMemo, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import type { BatchClass, BatchView } from "@/pages/admin/lms/BatchDrawer";
import MoveStudentDrawer, { type TimelineUnit } from "./MoveStudentDrawer";
import StudyTimeline from "./StudyTimeline";
import UnitStatusList from "./UnitStatusList";
import { KindTag, People, ResultCard, Skeleton, StatusPill } from "./batchKit";
import { addDays, btnSoft, dayName, dayShort, hm, melbourneToday, refusal, statusOf, type Kind } from "./batchUtil";

type Mine = BatchClass & { batch: string; kind: Kind };
const kindOf = (t: string): Kind => (t === "prerequisite" ? "prerequisite" : "regular");
const mondayOf = (d: string) => { const x = new Date(`${d}T00:00:00Z`); return addDays(d, -((x.getUTCDay() + 6) % 7)); };

export default function StudentTimetable({ enrolmentId, name, canMove, onClose, onChanged, onBatch }: { enrolmentId: string; name: string; canMove: boolean;
  onClose: () => void; onChanged: (message: string) => void; onBatch?: (id: string) => void }) {
  const [units, setUnits] = useState<TimelineUnit[] | null>(null);
  const [batches, setBatches] = useState<BatchView[]>([]);
  const [error, setError] = useState("");
  const [moving, setMoving] = useState<BatchView | null>(null);
  const [result, setResult] = useState<{ title: string; lines: string[] } | null>(null);
  const [again, setAgain] = useState(0);
  const today = melbourneToday();

  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("student_timeline", { p_enrolment: enrolmentId });
    if (e) { setError(refusal(e).message); setUnits([]); return; }
    const list = (((data as { units?: TimelineUnit[]; items?: TimelineUnit[] } | null)?.units ?? (data as { items?: TimelineUnit[] } | null)?.items) ?? [])
      .filter((u) => u.kind === "prereq" || u.kind === "regular");
    const ids = [...new Set(list.map((u) => u.batchId).filter((x): x is string => !!x))];
    const views = await Promise.all(ids.map((id) => supabase.rpc("batch_drawer", { p_batch: id }).then(({ data: v }) => v as BatchView | null)));
    setUnits(list);
    setBatches(views.filter((v): v is BatchView => !!v && (v.type === "regular" || v.type === "prerequisite"))
      .sort((a, b) => Number(a.type === "regular") - Number(b.type === "regular")));
    setAgain((n) => n + 1);
  }, [enrolmentId]);
  useEffect(() => { setUnits(null); void load(); }, [load]);
  useDataChanged(load);

  // only the student's own classes: the runs of their units in each batch, on their dates
  const mine = useMemo<Mine[]>(() => batches.flatMap((b) => {
    const own = (units ?? []).filter((u) => u.batchId === b.id && u.start && u.end);
    return b.classes.filter((c) => c.status !== "cancelled" && own.some((u) => (!u.unitId || !c.unitId || u.unitId === c.unitId) && c.date >= u.start! && c.date <= u.end!))
      .map((c) => ({ ...c, batch: b.name, kind: kindOf(b.type) }));
  }), [batches, units]);
  const startWeek = useMemo(() => mondayOf(mine.map((c) => c.date).filter((d) => d >= today).sort()[0] ?? today), [mine, today]);
  const [week, setWeek] = useState(startWeek);
  useEffect(() => setWeek(startWeek), [startWeek, again]);
  const days = Array.from({ length: 7 }, (_, i) => addDays(week, i));
  const inDay = (d: string) => mine.filter((c) => c.date === d).sort((x, y) => x.start.localeCompare(y.start));
  const shownDays = days.filter((d, i) => i < 5 || inDay(d).length);
  const weekHours = mine.filter((c) => c.date >= week && c.date <= addDays(week, 6))
    .reduce((h, c) => h + (Number(c.end.slice(0, 2)) * 60 + Number(c.end.slice(3, 5)) - Number(c.start.slice(0, 2)) * 60 - Number(c.start.slice(3, 5))) / 60, 0);

  return <Drawer title={name} width="wide" onClose={onClose} testId="student-timetable">
    <div className="space-y-6">
      {error ? <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p> : null}
      {result ? <ResultCard title={result.title} lines={result.lines} /> : null}
      {!units ? <div className="space-y-3"><Skeleton className="h-24 w-full" /><Skeleton className="h-40 w-full" /></div> : <>
        <section className="grid gap-3 sm:grid-cols-2" data-testid="student-timetable-batches">
          {!batches.length ? <p className="text-sm text-foreground-600">Not placed in a PreReq or Regular batch yet.</p> : batches.map((b) => {
            const own = units.filter((u) => u.batchId === b.id);
            const from = own.map((u) => u.start).filter(Boolean).sort()[0] ?? null, to = own.map((u) => u.end).filter(Boolean).sort().slice(-1)[0] ?? null;
            const next = mine.find((c) => c.date >= today && b.classes.some((x) => x.id === c.id));
            return <div key={b.id} className="space-y-3 rounded-2xl border border-background-200 bg-gradient-to-br from-white to-background-50 p-4" data-testid={`student-batch-${b.id}`}>
              <div className="flex flex-wrap items-center justify-between gap-2">
                {onBatch ? <button type="button" className="flex flex-wrap items-center gap-2 rounded-lg text-left font-semibold text-foreground-900 hover:underline" onClick={() => onBatch(b.id)} title={`Open ${b.name}`} data-testid="student-batch-open">
                  <KindTag kind={kindOf(b.type)} />{b.name}<StatusPill status={statusOf(b.active, b.filled)} /><i className="ri-external-link-line text-foreground-400" aria-hidden="true" /></button>
                  : <span className="flex flex-wrap items-center gap-2 font-semibold text-foreground-900"><KindTag kind={kindOf(b.type)} />{b.name}<StatusPill status={statusOf(b.active, b.filled)} /></span>}
                {canMove ? <button type="button" className={btnSoft} onClick={() => { setResult(null); setMoving(b); }} data-testid="student-batch-move">
                  <i className="ri-arrow-left-right-line" aria-hidden="true" />Move</button> : null}
              </div>
              <p className="text-sm text-foreground-600">{b.courseCode} · {(b.calendar ?? "").toUpperCase()} · {from ? `${dayShort(from)} – ${dayShort(to)}` : "No dates yet"} · {own.length} unit{own.length === 1 ? "" : "s"}</p>
              <People trainer={next?.trainer ?? b.trainer} room={next?.room ?? b.room} />
            </div>; })}
        </section>

        <section className="space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h3 className="font-semibold text-foreground-900">Week of {dayShort(week)} <span className="ml-1 text-sm font-normal text-foreground-500">{weekHours ? `${Math.round(weekHours * 10) / 10} h` : "no class"}</span></h3>
            <div className="flex gap-1">
              <button type="button" className={btnSoft} onClick={() => setWeek(addDays(week, -7))} aria-label="Previous week"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
              <button type="button" className={btnSoft} onClick={() => setWeek(mondayOf(today))}>Today</button>
              <button type="button" className={btnSoft} onClick={() => setWeek(addDays(week, 7))} aria-label="Next week"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
            </div>
          </div>
          <div className={`grid grid-cols-1 gap-2 sm:grid-cols-3 ${shownDays.length > 5 ? "lg:grid-cols-7" : "lg:grid-cols-5"}`} data-testid="student-timetable-week">
            {shownDays.map((d) => <div key={d} className={`min-h-[6rem] rounded-xl border p-2 ${d === today ? "border-primary-300 bg-primary-50/40" : "border-background-200 bg-white"}`}>
              <p className={`mb-2 text-xs font-semibold ${d === today ? "text-primary-700" : "text-foreground-500"}`}>{dayName(d)}</p>
              {inDay(d).length ? inDay(d).map((c) => <div key={c.id} className={`mb-1.5 rounded-lg border-l-4 px-2 py-1.5 text-xs ${c.past ? "border-background-300 bg-background-50 text-foreground-500" : c.kind === "prerequisite" ? "border-violet-500 bg-violet-50/70 text-foreground-800" : "border-primary-500 bg-primary-50/60 text-foreground-800"}`}>
                <p className="font-semibold tabular-nums">{hm(c.start)}–{hm(c.end)}</p>
                <p className="truncate">{c.unit ?? ""} <span className="text-foreground-500">· {c.batch}</span></p>
                <p className="truncate text-foreground-500">{[c.trainer, c.room].filter(Boolean).join(" · ") || "No trainer or room"}</p>
              </div>) : <p className="text-xs text-foreground-400">No class</p>}
            </div>)}
          </div>
        </section>

        <section className="space-y-2">
          <h3 className="font-semibold text-foreground-900">Units</h3>
          <StudyTimeline key={again} enrolmentId={enrolmentId} studentName={name} canMove={false} />
        </section>

        {/* UNIT-STATUS-WITH-DATES (owner 2026-12-17: "allow me to change status of unit with student") */}
        <section className="space-y-2" data-testid="student-unit-status">
          <h3 className="font-semibold text-foreground-900">Unit status</h3>
          <UnitStatusList enrolmentId={enrolmentId} canEdit={canMove} />
        </section>
      </>}
    </div>
    {moving ? <MoveStudentDrawer from={{ id: moving.id, name: moving.name, kind: kindOf(moving.type), side: moving.calendar === "voe" ? "voe" : "coe" }} student={{ enrolmentId, name }}
      onClose={() => setMoving(null)} onMoved={(title, lines) => { setMoving(null); setResult({ title, lines }); void load(); onChanged(title); }} /> : null}
  </Drawer>;
}
