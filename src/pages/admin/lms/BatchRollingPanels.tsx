// ROLLING-BATCH-VIEW (owner, 2026-12-11: "This is rolling batch too so this view is not making any sense"; "In place of this make student in
// batch with other changes"): a Regular batch is rolling (students join at any unit start and finish at different times), so its detail shows
// "Students in batch" (in place of Sessions delivered, which opens from its own button in a drawer); Now & next removed (owner 2026-12-11). Read only: cohort_detail and the unit places.
import ChangeBatch, { type BatchRef } from "@/pages/admin/lms/ChangeBatch";
import { ChangePlacementDrawer } from "@/pages/admin/components/StudentPlace";
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { useDataChanged } from "@/lib/liveData";

interface Run { batchId: string; unitId: string; code: string; name: string; start: string; end: string; status: string; trainer: string | null; current: boolean; done: boolean }
interface Member { enrolmentId: string; name: string; role: string; joined: string | null; status: string; waitingPrereq?: boolean; onBreak?: boolean; units?: Record<string, string> }
interface Place { batch_id: string; enrolment_id: string; allocation_status: string }

const fmt = (s: string | null | undefined) => (s ? new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const tag = "inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold";
// rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): labels of who is in the batch, as cohort_detail sends them; layout only, no configurable value.
const ROLE: Record<string, string> = { home: "Home batch", add_on: "Unit place", guest: "Guest" };
const STATUS: Record<string, string> = { tentative: "Tentative", active: "In progress", deferred: "Deferred", suspended: "Suspended", completed: "Completed" };

/** cohort_detail plus the unit places of the batch's unit runs, loaded again whenever data changes. */
function useBatchDetail(batchId: string) {
  const [runs, setRuns] = useState<Run[] | null>(null);
  const [members, setMembers] = useState<Member[]>([]);
  const [places, setPlaces] = useState<Place[]>([]);
  const [studentOf, setStudentOf] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("cohort_detail", { p_cohort: batchId });
    if (e) { setError(e.message); setRuns([]); return; }
    const d = (data ?? {}) as { units?: Run[]; students?: Member[] };
    // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value.
    const list = (d.units ?? []).filter((u) => u.status !== "cancelled");
    const seen = new Map<string, Member>();
    for (const s of d.students ?? []) if (!seen.has(s.enrolmentId)) seen.set(s.enrolmentId, s);
    const people = [...seen.values()].sort((a, b) => a.name.localeCompare(b.name));
    const ids = list.map((u) => u.batchId);
    const [pl, en] = await Promise.all([
      // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value.
      ids.length ? supabase.from("batch_allocations").select("batch_id, enrolment_id, allocation_status").in("batch_id", ids).in("allocation_status", ["active", "suspended", "completed"]) : Promise.resolve({ data: [] }),
      people.length ? supabase.from("intake_enrolments").select("id, student_id").in("id", people.map((m) => m.enrolmentId)) : Promise.resolve({ data: [] }),
    ]);
    setError("");
    setRuns(list);
    setMembers(people);
    setPlaces(((pl.data ?? []) as Place[]));
    setStudentOf(Object.fromEntries(((en.data ?? []) as { id: string; student_id: string }[]).map((r) => [r.id, r.student_id])));
  }, [batchId]);
  useEffect(() => { setRuns(null); void load(); }, [load]);
  useDataChanged(load);
  return { runs, members, places, studentOf, error };
}

/** Students in batch: who is in it now, how they are in it, and the unit they are on; a name opens the student's record. */
// QUICK-CLASS-EDIT (owner 2026-12-15: "for one class one batch move student all with ease"): each student has Move (to another batch of the
// same kind: ChangeBatch, the units still to come move; finished units and results stay).
// rule-policy: technical quick-class-edit 2026-12-15 owner (QUICK-CLASS-EDIT): the existing batch change, one tap from the student; no configurable value.
export function BatchStudentsPanel({ batchId, batch, canManage = false }: { batchId: string; batch?: BatchRef; canManage?: boolean }) {
  const { runs, members, studentOf, error } = useBatchDetail(batchId);
  const [q, setQ] = useState("");
  const [moving, setMoving] = useState<{ enrolmentId: string; name: string } | null>(null);
  const [moved, setMoved] = useState("");
  if (!runs) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="list" rows={5} label="Loading the students" />;
  const now = runs.filter((r) => r.current);
  const shown = members.filter((m) => !q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <div className="space-y-2 text-sm" data-testid="batch-students-panel">
    {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    {moved ? <p role="status" className="rounded-lg bg-emerald-50 p-2 text-sm text-emerald-800">{moved}</p> : null}
    <div className="flex flex-wrap items-center gap-2">
      <span className="text-xs font-semibold text-foreground-700">{members.length} student{members.length === 1 ? "" : "s"} in this batch</span>
      {members.length > 6 ? <input type="search" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search students…" aria-label="Search students"
        className="ml-auto min-w-0 rounded-md border border-background-300 bg-white px-2 py-1 text-xs" /> : null}
    </div>
    {!members.length ? <p className="rounded-lg border border-dashed border-background-300 p-4 text-center text-foreground-500">No students yet. The batch waits for its first student; its room and trainer are picked when that student is placed.</p>
      : <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{shown.map((m) => {
        const unitNow = now.find((r) => m.units?.[r.unitId]);
        const sid = studentOf[m.enrolmentId];
        const name = <span className="font-semibold text-foreground-950">{m.name}</span>;
        // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value.
        return <li key={m.enrolmentId} className="flex flex-wrap items-center gap-2 px-3 py-2" data-testid="batch-student-row">
          <div className="min-w-[160px] flex-1">
            {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value. */}
            {sid ? <Link to={`/admin/students/${sid}?enrolment=${m.enrolmentId}`} className="hover:underline">{name}</Link> : name}
            <div className="text-xs text-foreground-500">{ROLE[m.role] ?? m.role}{m.joined ? ` · joined ${fmt(m.joined)}` : ""}{unitNow ? ` · now ${unitNow.code}` : ""}</div>
          </div>
          {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value. */}
          <span className={`${tag} bg-background-100 text-foreground-800`}>{STATUS[m.status] ?? m.status}</span>
          {m.onBreak ? <span className={`${tag} bg-amber-100 text-amber-900`}>On a break</span> : null}
          {m.waitingPrereq ? <span className={`${tag} bg-sky-100 text-sky-900`}>Waiting for PreReq</span> : null}
          {canManage && batch ? <button type="button" onClick={() => setMoving({ enrolmentId: m.enrolmentId, name: m.name })} data-testid="batch-student-move"
            className="inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-2 py-0.5 text-xs font-semibold text-foreground-800 hover:bg-background-100">
            <i className="ri-arrow-left-right-line" aria-hidden="true" />Move</button> : null}
        </li>;
      })}</ul>}
    {/* // rule-policy: technical student-place-screens 2026-12-16 owner (STUDENT-PLACE): a Regular / PreReq move goes through the one Change start / batch drawer; Catch-up keeps its own. */}
    {moving && batch && batch.type !== "catch_up" ? <ChangePlacementDrawer enrolmentId={moving.enrolmentId} title={`Change start / batch · ${moving.name}`} onClose={() => setMoving(null)} onDone={(m) => { setMoving(null); setMoved(m); }} /> : null}
    {moving && batch && batch.type === "catch_up" ? <ChangeBatch from={batch} student={moving} onClose={() => setMoving(null)} onDone={async (m) => { setMoving(null); setMoved(m); }} /> : null}
  </div>;
}
