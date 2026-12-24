// ENROLMENT-TABLE (owner, 2026-12-01: "give me a proper view so that with 1000+ students I can track all of them"): every enrolment in one
// table that sorts by any column, pages 50 at a time and groups by course, intake or status; a row opens the enrolment.
import { Fragment, useMemo, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";

export interface TableRow {
  id: string; status: string; label: string; studentName: string | null; studentNumber: string | null; courseCode: string | null;
  homeCohort: string | null; startDate: string | null; expectedEnd: string | null; unitsDone: number; unitsTotal: number;
  problems: number; openTasks: number; outsidePending?: number; onCatchUp?: boolean; toneClass: string;
}
type Key = "student" | "course" | "intake" | "status" | "progress" | "todo" | "start" | "end";
type Group = "none" | "course" | "intake" | "status";
const PAGE = 50;
const fmt = (s: string | null) => (s ? new Date(s.slice(0, 10) + "T00:00:00Z").toLocaleDateString(undefined, { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" }) : "—");
const todoOf = (r: TableRow) => r.problems + r.openTasks + (r.outsidePending ?? 0);
const value = (r: TableRow, k: Key): string | number => k === "student" ? (r.studentName ?? "").toLowerCase() : k === "course" ? r.courseCode ?? "" : k === "intake" ? r.homeCohort ?? ""
  : k === "status" ? r.label : k === "progress" ? (r.unitsTotal ? r.unitsDone / r.unitsTotal : 0) : k === "todo" ? todoOf(r) : k === "start" ? r.startDate ?? "" : r.expectedEnd ?? "";

export default function EnrolmentsTable({ rows, onOpen }: { rows: TableRow[]; onOpen: (id: string) => void }) {
  const [sort, setSort] = useState<{ key: Key; desc: boolean }>({ key: "student", desc: false });
  const [group, setGroup] = useState<Group>("none");
  const [page, setPage] = useState(0);
  const sorted = useMemo(() => [...rows].sort((a, b) => {
    const x = value(a, sort.key), y = value(b, sort.key);
    const c = typeof x === "number" && typeof y === "number" ? x - y : String(x).localeCompare(String(y));
    return sort.desc ? -c : c;
  }), [rows, sort]);
  const groupOf = (r: TableRow) => group === "course" ? r.courseCode ?? "No course" : group === "intake" ? r.homeCohort ?? "No intake" : group === "status" ? r.label : "";
  const ordered = useMemo(() => (group === "none" ? sorted : [...sorted].sort((a, b) => groupOf(a).localeCompare(groupOf(b)))),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- groupOf reads group only
    [sorted, group]);
  const pages = Math.max(1, Math.ceil(ordered.length / PAGE));
  const at = Math.min(page, pages - 1);
  const slice = ordered.slice(at * PAGE, at * PAGE + PAGE);
  const counts = useMemo(() => { const m = new Map<string, number>(); for (const r of ordered) m.set(groupOf(r), (m.get(groupOf(r)) ?? 0) + 1); return m; },
    // eslint-disable-next-line react-hooks/exhaustive-deps -- groupOf reads group only
    [ordered, group]);
  const head = (k: Key, label: string, right = false) => <th className={`px-3 py-2 ${right ? "text-right" : ""}`}>
    <button type="button" onClick={() => { setSort((s) => ({ key: k, desc: s.key === k ? !s.desc : false })); setPage(0); }} className="inline-flex items-center gap-1 font-semibold uppercase hover:text-foreground-900">
      {label}{sort.key === k ? <i className={sort.desc ? "ri-arrow-down-s-line" : "ri-arrow-up-s-line"} aria-hidden="true" /> : null}</button></th>;
  return <div className="overflow-hidden rounded-xl border border-background-200 bg-background-50 shadow-sm">
    <div className="flex flex-wrap items-center justify-between gap-2 border-b border-background-200 px-3 py-2 text-xs text-foreground-600">
      <span><b className="text-foreground-900">{rows.length}</b> shown{pages > 1 ? ` · page ${at + 1} of ${pages}` : ""}</span>
      <label className="inline-flex items-center gap-1.5">Group by
        <SearchableSelect value={group} onChange={(e) => { setGroup(e.target.value as Group); setPage(0); }} className="rounded-md border border-background-300 bg-white px-2 py-1 text-xs">
          <option value="none">Nothing</option><option value="course">Course</option><option value="intake">Cohort / intake</option><option value="status">Status</option></SearchableSelect></label>
    </div>
    <div className="overflow-x-auto"><table className="w-full min-w-[900px] text-left text-sm">
      <thead className="bg-background-100 text-[11px] text-foreground-500"><tr>
        {head("student", "Student")}{head("course", "Course")}{head("intake", "Cohort / intake")}{head("status", "Status")}{head("progress", "Units", true)}{head("todo", "To do", true)}{head("start", "Start")}{head("end", "Course end date")}
      </tr></thead>
      <tbody>{slice.map((r, i) => {
        const g = groupOf(r);
        const newGroup = group !== "none" && (i === 0 || groupOf(slice[i - 1]) !== g);
        const todo = todoOf(r);
        const pct = r.unitsTotal ? Math.round((r.unitsDone / r.unitsTotal) * 100) : 0;
        return <Fragment key={r.id}>
          {newGroup ? <tr className="bg-background-100/70"><td colSpan={8} className="px-3 py-1.5 text-xs font-bold text-foreground-800">{g} <span className="font-normal text-foreground-500">({counts.get(g) ?? 0})</span></td></tr> : null}
          <tr onClick={() => onOpen(r.id)} className="cursor-pointer border-t border-background-100 hover:bg-primary-50">
            <td className="px-3 py-2"><span className="font-semibold text-foreground-950">{r.studentName ?? "Unnamed student"}</span>{r.studentNumber ? <span className="ml-1 text-xs text-foreground-500">{r.studentNumber}</span> : null}
              {r.onCatchUp ? <span className="ml-1.5 rounded-full bg-sky-100 px-1.5 text-[11px] font-semibold text-sky-800">Catch-up</span> : null}</td>
            <td className="px-3 py-2 text-xs">{r.courseCode ?? "—"}</td>
            <td className="max-w-[14rem] truncate px-3 py-2 text-xs">{r.homeCohort ?? "—"}</td>
            <td className="px-3 py-2"><span className={`rounded-full border px-2 py-0.5 text-[11px] font-semibold ${r.toneClass}`}>{r.label}</span></td>
            <td className="px-3 py-2 text-right"><span className="inline-flex items-center gap-1.5"><span className="h-1.5 w-16 rounded-full bg-background-200"><span className="block h-1.5 rounded-full bg-primary-500" style={{ width: `${pct}%` }} /></span>
              <span className="text-xs tabular-nums text-foreground-600">{r.unitsDone}/{r.unitsTotal}</span></span></td>
            <td className="px-3 py-2 text-right">{todo ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-[11px] font-semibold text-red-800">{todo}</span> : <span className="text-xs text-foreground-400">—</span>}</td>
            <td className="whitespace-nowrap px-3 py-2 text-xs">{fmt(r.startDate)}</td>
            <td className="whitespace-nowrap px-3 py-2 text-xs">{fmt(r.expectedEnd)}</td>
          </tr>
        </Fragment>;
      })}
        {!slice.length ? <tr><td colSpan={8} className="p-8 text-center text-sm text-foreground-500">No enrolments match.</td></tr> : null}</tbody>
    </table></div>
    {pages > 1 ? <div className="flex items-center justify-end gap-2 border-t border-background-200 px-3 py-2 text-xs">
      <button type="button" disabled={at === 0} onClick={() => setPage(at - 1)} className="rounded-md border border-background-300 px-2 py-1 font-semibold disabled:opacity-40">Previous</button>
      <span>{at * PAGE + 1}–{Math.min(ordered.length, at * PAGE + PAGE)} of {ordered.length}</span>
      <button type="button" disabled={at >= pages - 1} onClick={() => setPage(at + 1)} className="rounded-md border border-background-300 px-2 py-1 font-semibold disabled:opacity-40">Next</button>
    </div> : null}
  </div>;
}
