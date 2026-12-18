// UNIT-STATUS-WITH-DATES (owner 2026-12-17: "allow me to change status of unit with student"): the student's units in their timetable
// drawer, each with its status (Auto / Manual) and Change, which opens UnitStatusDrawer. Reads enrolment_unit_status and student_timeline.
// rule-policy: technical unit-status-with-dates 2026-12-17 owner (UNIT-STATUS-WITH-DATES): the status and the dates the database asks for; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";
import type { TimelineUnit } from "./MoveStudentDrawer";
import { ResultCard, Skeleton } from "./batchKit";
import { btnSoft, dayShort, refusal } from "./batchUtil";
import UnitStatusDrawer, { type UnitStatusTarget } from "./UnitStatusDrawer";
import { UNIT_STATUS_TONE } from "./unitStatusCodes";
import { ProofLink } from "@/pages/admin/components/priorUnits/PriorUnitsStep";

type Status = { avetmiss: string | null; avetmissLabel: string | null; manual?: boolean; unitRow: boolean; intakeId: string | null; assessment: string; proof?: string | null; proofNote?: string | null };

export default function UnitStatusList({ enrolmentId, canEdit }: { enrolmentId: string; canEdit: boolean }) {
  const [rows, setRows] = useState<(TimelineUnit & { st: Status | null })[] | null>(null);
  const [studentId, setStudentId] = useState<string | null>(null);
  const [error, setError] = useState("");
  const [open, setOpen] = useState<UnitStatusTarget | null>(null);
  const [done, setDone] = useState("");
  const load = useCallback(async () => {
    const [tl, us, en] = await Promise.all([
      supabase.rpc("student_timeline", { p_enrolment: enrolmentId }),
      supabase.rpc("enrolment_unit_status", { p_enrolment: enrolmentId }),
      supabase.from("intake_enrolments").select("student_id").eq("id", enrolmentId).maybeSingle(),
    ]);
    if (tl.error || us.error) { setError(refusal((tl.error ?? us.error)!).message); setRows([]); return; }
    const items = (((tl.data as { units?: TimelineUnit[]; items?: TimelineUnit[] } | null)?.units ?? (tl.data as { items?: TimelineUnit[] } | null)?.items) ?? [])
      .filter((u) => u.kind === "prereq" || u.kind === "regular");
    const status = (us.data ?? {}) as Record<string, Status>;
    const seen = new Set<string>();
    const fromTimeline = items.filter((u) => u.unitId && !seen.has(u.unitId) && seen.add(u.unitId)).map((u) => ({ ...u, st: status[u.unitId!] ?? null }));
    // a unit the timeline leaves out (withdrawn, credit transfer, RPL...) still has its status, so it stays in the list to see or change
    const rest = Object.keys(status).filter((id) => !seen.has(id));
    const { data: names } = rest.length ? await supabase.from("cms_course_units").select("id,code,name").in("id", rest) : { data: [] };
    const nameOf = new Map(((names ?? []) as { id: string; code: string | null; name: string | null }[]).map((x) => [x.id, x]));
    setRows([...fromTimeline, ...rest.map((id) => ({ unitId: id, code: nameOf.get(id)?.code ?? id, name: nameOf.get(id)?.name ?? "", start: null, end: null, st: status[id] } as unknown as TimelineUnit & { st: Status }))]);
    setStudentId((en.data as { student_id: string } | null)?.student_id ?? null);
    setError("");
  }, [enrolmentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);

  if (!rows) return <Skeleton className="h-24 w-full" />;
  return <div className="space-y-2">
    {error ? <p role="alert" className="rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{error}</p> : null}
    {done ? <ResultCard title={done} lines={[]} /> : null}
    {!rows.length ? <p className="text-sm text-foreground-600">No units yet.</p> : <ul className="divide-y divide-background-100 overflow-hidden rounded-2xl border border-background-200 bg-white" data-testid="unit-status-list">
      {rows.map((u) => {
        const st = u.st; const ready = !!st?.intakeId && !!studentId; // UNIT-STATUS-NO-CLASS: a unit without a class can be changed too (the save makes its row)
        return <li key={u.unitId} className="flex flex-wrap items-center gap-x-3 gap-y-1 px-4 py-2.5 text-sm" data-testid={`unit-status-row-${u.unitId}`}>
          <span className="min-w-0 flex-1"><b>{u.code}</b> <span className="text-foreground-600">{u.name}</span>
            <span className="block text-xs text-foreground-500">{u.start ? `${dayShort(u.start)} – ${dayShort(u.end)}` : "No dates yet"}{st ? ` · ${st.assessment}` : ""}</span></span>
          <span className={`rounded-md border px-2 py-0.5 text-xs font-semibold ${st?.avetmiss ? UNIT_STATUS_TONE[st.avetmiss] ?? "border-background-300 bg-white text-foreground-700" : "border-background-200 bg-background-50 text-foreground-500"}`} data-testid="unit-status-now">
            {st?.avetmiss ? (st.avetmissLabel ?? st.avetmiss) : "No status yet"}</span>
          {st?.avetmiss ? <span className="text-[11px] text-foreground-500">{st.manual ? "Manual" : "Auto"}</span> : null}
          <ProofLink path={st?.proof} />
          {canEdit ? <button type="button" className={btnSoft} disabled={!ready} title={ready ? undefined : "This unit has no unit row yet: it gets one once the student is placed in it."}
            onClick={() => { setDone(""); setOpen({ intakeId: st!.intakeId!, unitId: u.unitId!, studentId: studentId!, code: u.code ?? "", name: u.name ?? "", current: st!.avetmiss, manual: !!st!.manual, plannedStart: u.start ?? null, plannedEnd: u.end ?? null , proof: st!.proof ?? null, proofNote: st!.proofNote ?? null}); }}
            data-testid="unit-status-change">Change</button> : null}
        </li>; })}
    </ul>}
    {open ? <UnitStatusDrawer target={open} onClose={() => setOpen(null)} onSaved={(m) => { setOpen(null); setDone(m); void load(); }} /> : null}
  </div>;
}
