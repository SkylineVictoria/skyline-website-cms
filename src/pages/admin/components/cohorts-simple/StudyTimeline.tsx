// COHORTS-SIMPLE · Study timeline (owner 2026-12-17): one continuous timeline on the student profile: PreReq units, then Regular units, each
// with its batch, dates and Done / In progress / Upcoming; Move on a batch opens the Move student drawer. Shown when the admin uses the
// Simple view; the other views keep the existing timeline.
// rule-policy: technical cohorts-simple 2026-12-17 owner (COHORTS-SIMPLE): read-only student_timeline and the Move drawer; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import MoveStudentDrawer, { type TimelineUnit } from "./MoveStudentDrawer";
import { ResultCard, Skeleton } from "./batchKit";
import { InheritSign } from "@/components/ui/InheritSign";
import { useInheritSigns } from "@/components/ui/inheritSigns";
import { btnGhost, dayShort, melbourneToday, refusal, type Side } from "./batchUtil";

type BatchRef = { id: string; name: string; kind: "regular" | "prerequisite"; side: Side };

export default function StudyTimeline({ enrolmentId, studentName, canMove = true, onMoved }: { enrolmentId: string; studentName: string; canMove?: boolean; onMoved?: (m: string) => void }) {
  const [units, setUnits] = useState<TimelineUnit[] | null>(null);
  const [batches, setBatches] = useState<BatchRef[]>([]);
  const [error, setError] = useState("");
  const [moving, setMoving] = useState<BatchRef | null>(null);
  const [result, setResult] = useState<{ title: string; lines: string[] } | null>(null);
  // INHERIT-SIGNS: each unit's dates follow the batch week / PreReq run, or are changed here / kept
  const signs = useInheritSigns({ enrolment: enrolmentId });
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("student_timeline", { p_enrolment: enrolmentId });
    if (e) { setError(refusal(e).message); setUnits([]); return; }
    const list = (((data as { units?: TimelineUnit[]; items?: TimelineUnit[] } | null)?.units ?? (data as { items?: TimelineUnit[] } | null)?.items) ?? [])
      .filter((u) => u.kind === "prereq" || u.kind === "regular");
    setUnits(list);
    const ids = [...new Set(list.map((u) => u.batchId).filter((x): x is string => !!x))];
    const { data: bs } = ids.length ? await supabase.from("intake_batches").select("id,name,code,cohort_type,calendar").in("id", ids) : { data: [] };
    setBatches(((bs ?? []) as { id: string; name: string | null; code: string | null; cohort_type: string; calendar: string | null }[])
      .filter((x) => x.cohort_type === "regular" || x.cohort_type === "prerequisite")
      .map((x) => ({ id: x.id, name: x.name || x.code || "Batch", kind: x.cohort_type as BatchRef["kind"], side: x.calendar === "voe" ? "voe" : "coe" })));
  }, [enrolmentId]);
  useEffect(() => { setUnits(null); void load(); }, [load]);
  useDataChanged(load);
  const today = melbourneToday();
  if (error) return <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p>;
  if (!units) return <div className="space-y-2"><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-full" /><Skeleton className="h-10 w-2/3" /></div>;
  if (!units.length) return <p className="text-sm text-foreground-600">No units are placed yet.</p>;
  const sorted = [...units].sort((a, b) => Number(a.kind === "regular") - Number(b.kind === "regular") || (a.start ?? "9999").localeCompare(b.start ?? "9999"));
  const stateOf = (u: TimelineUnit) => (u.done || (u.end ?? "") < today ? "done" : (u.start ?? "") <= today ? "now" : "next");
  return <div className="space-y-3" data-testid="study-timeline">
    {result ? <ResultCard title={result.title} lines={result.lines} /> : null}
    <div className="flex flex-wrap gap-2">
      {batches.sort((a, b) => Number(a.kind === "regular") - Number(b.kind === "regular")).map((b) => <span key={b.id} className={`inline-flex items-center gap-1.5 rounded-full py-0.5 pl-2.5 pr-1 text-xs ${b.kind === "prerequisite" ? "bg-violet-50 text-violet-900" : "bg-primary-50 text-primary-900"}`}>
        <b>{b.kind === "prerequisite" ? "PreReq" : "Regular"}</b> · {b.name}
        {canMove ? <button type="button" className={`${btnGhost} !px-2 !py-0.5 text-xs`} onClick={() => { setResult(null); setMoving(b); }} data-testid="study-timeline-move">Move</button> : null}</span>)}
    </div>
    <ol className="relative space-y-1.5 border-l-2 border-background-200 pl-4">
      {sorted.map((u, i) => { const st = stateOf(u); const b = batches.find((x) => x.id === u.batchId);
        return <li key={`${u.kind}-${u.unitId ?? u.code ?? i}`} className="relative">
          <span className={`absolute -left-[1.4rem] top-3 h-3 w-3 rounded-full border-2 ${st === "now" ? "border-primary-600 bg-primary-600 ring-4 ring-primary-100" : st === "done" ? "border-emerald-500 bg-emerald-500" : "border-background-300 bg-white"}`} aria-hidden="true" />
          <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-xl px-3 py-2 text-sm ${st === "now" ? "bg-primary-50 ring-1 ring-primary-200" : st === "done" ? "bg-background-50 text-foreground-500" : "bg-white ring-1 ring-background-100"}`}>
            <span className="min-w-0 basis-full sm:basis-auto sm:flex-1"><b className="mr-2">{u.code}</b><span className="text-foreground-700">{u.name}</span></span>
            {b ? <span className={`rounded-md px-1.5 py-0.5 text-[11px] font-semibold ${b.kind === "prerequisite" ? "bg-violet-100 text-violet-800" : "bg-primary-100 text-primary-800"}`}>{b.name}</span> : null}
            <span className="text-xs tabular-nums">{dayShort(u.start)} – {dayShort(u.end)}<InheritSign sign={u.unitId ? signs[u.unitId] : null} /></span>
            <span className={`text-xs font-semibold ${st === "done" ? "text-emerald-700" : st === "now" ? "text-primary-700" : "text-foreground-500"}`}>{st === "done" ? "Done ✓" : st === "now" ? "In progress" : "Upcoming"}</span>
          </div></li>; })}
    </ol>
    {moving ? <MoveStudentDrawer from={moving} student={{ enrolmentId, name: studentName }} onClose={() => setMoving(null)}
      onMoved={(title, lines) => { setMoving(null); setResult({ title, lines }); void load(); onMoved?.(title); }} /> : null}
  </div>;
}
