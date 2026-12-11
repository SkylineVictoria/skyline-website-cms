// ROLLING-BATCH-VIEW (owner, 2026-12-11: "This is rolling batch too so this view is not making any sense"; "In place of this make student in
// batch with other changes"): a Regular batch is rolling (students join at any unit start and finish at different times), so its detail shows
// "Now & next" (the unit running now and the next unit starts, with who joins, who finishes and the seats free there) and "Students in batch"
// (in place of Sessions delivered, which opens from its own button in a drawer). Read only: cohort_detail and the unit places.
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useMemo, useState } from "react";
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

/** Now & next: the unit running now and the next unit starts, with who joins, who finishes and the seats free there. */
export function BatchNowNext({ batchId, seats, calendarEnd }: { batchId: string; seats: number | null; calendarEnd: string | null }) {
  const { runs, places, error } = useBatchDetail(batchId);
  const view = useMemo(() => {
    if (!runs) return null;
    const runOf = new Map(runs.map((r) => [r.batchId, r]));
    const byEnrol = new Map<string, Run[]>();
    for (const p of places) { const r = runOf.get(p.batch_id); if (r) byEnrol.set(p.enrolment_id, [...(byEnrol.get(p.enrolment_id) ?? []), r]); }
    const firstStart = new Map<string, string>(); const lastEnd = new Map<string, string>();
    for (const [e, rs] of byEnrol) {
      firstStart.set(e, rs.reduce((m, r) => (r.start < m ? r.start : m), rs[0].start));
      lastEnd.set(e, rs.reduce((m, r) => (r.end > m ? r.end : m), rs[0].end));
    }
    // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): read-only view of who is in the batch and its unit runs; layout only, no configurable value.
    const inRun = (ids: string[]) => new Set(places.filter((p) => ids.includes(p.batch_id) && p.allocation_status !== "completed").map((p) => p.enrolment_id));
    const now = runs.filter((r) => r.current);
    const nowStudents = inRun(now.map((r) => r.batchId));
    const starts = [...new Set(runs.filter((r) => !r.current && !r.done).map((r) => r.start))].sort().slice(0, 4).map((date) => {
      const at = runs.filter((r) => r.start === date);
      const students = inRun(at.map((r) => r.batchId));
      const ends = new Set(at.map((r) => r.end));
      return { date, units: at, students: students.size,
        joining: [...firstStart].filter(([, s]) => s === date).length,
        finishing: [...lastEnd].filter(([e, end]) => ends.has(end) && students.has(e)).length };
    });
    return { now, nowStudents: nowStudents.size, starts };
  }, [runs, places]);

  if (!view) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={4} columns={4} label="Loading the units" />;
  const free = (n: number) => (seats ? Math.max(0, seats - n) : null);
  return <div className="space-y-3 text-sm" data-testid="batch-now-next">
    {/* // rule-policy: technical rolling-batch-view 2026-12-11 owner (ROLLING-BATCH-VIEW): a Regular batch rolls; the dates are the calendar's reach, not one group's course; layout only, no configurable value. */}
    <p className="text-xs text-foreground-600">Rolling batch: students join at any unit start and finish at different times. Its calendar runs to {fmt(calendarEnd)}.</p>
    {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    <section className="rounded-lg border border-primary-200 bg-primary-50/40 p-3" aria-label="Running now">
      <div className="mb-1 flex flex-wrap items-center justify-between gap-2">
        <h3 className="text-xs font-bold uppercase tracking-wide text-primary-800">Running now</h3>
        <span className={`${tag} ${seats && view.nowStudents >= seats ? "bg-red-100 text-red-800" : "bg-white text-foreground-800"}`} data-testid="now-in-class">
          In class now: {view.nowStudents}{seats ? ` / ${seats}` : ""}</span>
      </div>
      {view.now.length ? <ul className="space-y-1">{view.now.map((r) => <li key={r.batchId} className="flex flex-wrap items-baseline gap-x-2">
        <span className="font-semibold">{r.code}</span><span className="text-foreground-700">{r.name}</span>
        <span className="text-xs text-foreground-500">{fmt(r.start)} – {fmt(r.end)}{r.trainer ? ` · ${r.trainer}` : ""}</span></li>)}</ul>
        : <p className="text-foreground-500">No unit is running today (a break or between units).</p>}
    </section>
    <section aria-label="Next unit starts">
      <h3 className="mb-1.5 text-xs font-bold uppercase tracking-wide text-foreground-600">Next unit starts</h3>
      {view.starts.length ? <ul className="divide-y divide-background-200 rounded-lg border border-background-200">{view.starts.map((s) => {
        const f = free(s.students);
        return <li key={s.date} className="flex flex-wrap items-center gap-2 px-3 py-2.5" data-testid="next-start">
          <div className="min-w-[160px] flex-1">
            <div className="font-semibold">{new Date(`${s.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" })}</div>
            <div className="text-xs text-foreground-600">{s.units.map((u) => u.code).join(", ")}{s.units[0]?.name && s.units.length === 1 ? ` · ${s.units[0].name}` : ""}</div>
          </div>
          <span className={`${tag} bg-background-100 text-foreground-800`}>{s.students} in class</span>
          {s.joining ? <span className={`${tag} bg-green-100 text-green-800`}>{s.joining} joining</span> : null}
          {s.finishing ? <span className={`${tag} bg-amber-100 text-amber-900`}>{s.finishing} finishing</span> : null}
          {f !== null ? <span className={`${tag} ${f === 0 ? "bg-red-100 text-red-800" : "bg-primary-100 text-primary-900"}`}>{f === 0 ? "Full" : `${f} seat${f === 1 ? "" : "s"} free`}</span> : null}
        </li>;
      })}</ul> : <p className="text-foreground-500">No unit starts ahead: use Keep running to add the next cycles.</p>}
    </section>
  </div>;
}

/** Students in batch: who is in it now, how they are in it, and the unit they are on; a name opens the student's record. */
export function BatchStudentsPanel({ batchId }: { batchId: string }) {
  const { runs, members, studentOf, error } = useBatchDetail(batchId);
  const [q, setQ] = useState("");
  if (!runs) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="list" rows={5} label="Loading the students" />;
  const now = runs.filter((r) => r.current);
  const shown = members.filter((m) => !q.trim() || m.name.toLowerCase().includes(q.trim().toLowerCase()));
  return <div className="space-y-2 text-sm" data-testid="batch-students-panel">
    {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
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
        </li>;
      })}</ul>}
  </div>;
}
