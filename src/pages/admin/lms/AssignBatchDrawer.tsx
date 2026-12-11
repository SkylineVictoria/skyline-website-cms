// ASSIGN-BATCH (owner 2026-12-11: "create assign batch drawer like this and allow to change if there is no student in it and allow admin to
// change exactly like this"): one drawer, opened from every batch list, that sets a batch's week with the slot planner (BatchSlotPlanner: the
// week's boxes, green = a trainer and a room free there for 12 weeks, red = why not; a picked box's Change trainer / room sets that class).
// Only an Admin or RTO Manager changes it, and only while no student is in the batch (BATCH-WAITS-FOR-STUDENTS: until then its classes book
// nothing). With students it is shown locked, with what to do instead.
// rule-policy: technical assign-batch 2026-12-11 owner (ASSIGN-BATCH): the week is changed here only without students, by an Admin or RTO Manager; the database checks the week (batch_week_save); no configurable value.
import { useCallback, useEffect, useState } from "react";
import Drawer from "@/components/ui/Drawer";
import LoadingState from "@/components/ui/LoadingState";
import BatchSlotPlanner from "@/pages/admin/lms/BatchSlotPlanner";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto } from "@/pages/admin/lib/rto";
import { useDataChanged } from "@/lib/liveData";

type Info = { name: string; courseId: string | null; calendar: string | null; type: string; waiting: boolean; active: boolean; students: number };

const kindLabel = (i: Info) => (i.type === "catch_up" ? "Catch-up" : i.type === "prerequisite" ? "PreReq" : i.calendar === "voe" ? "VoE Regular" : "CoE Regular");

/** Loads what the drawer needs: the batch, whether it waits for students, and how many students are in it. */
async function loadInfo(batchId: string): Promise<Info> {
  const [b, s, h] = await Promise.all([
    supabase.from("intake_batches").select("name, course_id, calendar, cohort_type, waiting_students, is_active").eq("id", batchId).maybeSingle(),
    supabase.from("batch_students").select("enrolment_id", { count: "exact", head: true }).eq("batch_id", batchId).is("archived_at", null),
    supabase.from("intake_enrolments").select("id", { count: "exact", head: true }).eq("home_cohort_id", batchId).in("status", ["tentative", "active", "deferred", "suspended", "completed"]),
  ]);
  if (b.error) throw new Error(b.error.message);
  if (!b.data) throw new Error("This batch could not be found.");
  const r = b.data as { name: string; course_id: string | null; calendar: string | null; cohort_type: string; waiting_students: boolean; is_active: boolean };
  return { name: r.name, courseId: r.course_id, calendar: r.calendar, type: r.cohort_type, waiting: r.waiting_students, active: r.is_active,
    students: Math.max(s.count ?? 0, h.count ?? 0) };
}

export default function AssignBatchDrawer({ batchId, onClose, onSaved }: { batchId: string; onClose: () => void; onSaved?: () => void }) {
  const [info, setInfo] = useState<Info | null>(null);
  const [admin, setAdmin] = useState<boolean | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const load = useCallback(async () => {
    try { setInfo(await loadInfo(batchId)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The batch could not be loaded."); }
  }, [batchId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load);
  useEffect(() => { rto<{ rtoManager: boolean; admin: boolean }>("me").then((me) => setAdmin(me.rtoManager || me.admin)).catch(() => setAdmin(false)); }, []);

  const locked = !!info && info.students > 0;
  return <Drawer width="wide" onClose={onClose} testId="assign-batch-drawer"
    title={<span className="flex items-center gap-2"><span className="grid h-8 w-8 place-items-center rounded-lg bg-primary-50 text-primary-700"><i className="ri-calendar-schedule-line" aria-hidden="true" /></span>
      Assign batch{info ? ` · ${info.name}` : ""}</span>}>
    <div className="space-y-4 text-sm">
      {error ? <p role="alert" className="rounded-xl bg-red-50 px-4 py-3 text-red-800 ring-1 ring-red-200">{error}</p> : null}
      {!info || admin === null ? (error ? null : <LoadingState variant="list" rows={4} label="Loading the batch" />) : <>
        <div className="flex flex-wrap items-center gap-2" data-testid="assign-batch-state">
          <span className="rounded-full bg-background-100 px-2.5 py-0.5 text-xs font-semibold text-foreground-700 ring-1 ring-background-200">{kindLabel(info)}</span>
          {locked ? <span className="rounded-full bg-sky-50 px-2.5 py-0.5 text-xs font-semibold text-sky-800 ring-1 ring-sky-200">{info.students} student{info.students === 1 ? "" : "s"} in it</span>
            : <span className="rounded-full bg-amber-50 px-2.5 py-0.5 text-xs font-semibold text-amber-800 ring-1 ring-amber-200">Not active · waits for its first student</span>}
          {!info.active ? <span className="rounded-full bg-background-100 px-2.5 py-0.5 text-xs font-semibold text-foreground-600 ring-1 ring-background-200">Deactivated</span> : null}
        </div>
        {locked ? <div className="rounded-2xl bg-background-50 p-4 ring-1 ring-background-200" data-testid="assign-batch-locked">
          <p className="flex items-center gap-2 font-semibold text-foreground-900"><i className="ri-lock-line" aria-hidden="true" />Locked: students are in this batch</p>
          <p className="mt-1 text-foreground-700">A batch&rsquo;s week, trainer and room are assigned here only while no student is in it. Move its students to another batch first (the batch&rsquo;s Students), or change single classes on its Weekly timetable.</p>
        </div>
          : !admin ? <div className="rounded-2xl bg-background-50 p-4 ring-1 ring-background-200" data-testid="assign-batch-not-admin">
            <p className="flex items-center gap-2 font-semibold text-foreground-900"><i className="ri-lock-line" aria-hidden="true" />Only an Admin or RTO Manager assigns a batch</p>
            <p className="mt-1 text-foreground-700">Ask one of them to pick its days, times, trainer and room.</p></div>
          : <>
            <p className="text-foreground-700">Its rooms and trainers are not booked until its first student joins; then its classes are booked as picked here (a room or trainer taken by then is named so you can change it).</p>
            {notice ? <p role="status" className="rounded-xl bg-emerald-50 px-4 py-3 text-emerald-900 ring-1 ring-emerald-200">{notice}</p> : null}
            <BatchSlotPlanner key={batchId} batchId={batchId} courseId={info.courseId ?? undefined} from={null}
              onSaved={() => { setNotice("Batch assigned: its week, trainers and rooms are saved."); void load(); onSaved?.(); }} />
          </>}
      </>}
    </div>
  </Drawer>;
}
