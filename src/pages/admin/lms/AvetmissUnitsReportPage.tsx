import LoadingState from "@/components/ui/LoadingState";
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { avetmissUnitsReport, exceptionBadges, type AvetmissUnitsReport } from "@/pages/admin/lib/officeUse";
import SearchableSelect from "@/components/ui/SearchableSelect";

/**
 * UNIT-COMPLETION-EXCEPTIONS (owner 2026-12-02: "grab units for all AVETMISS statuses for all units"): every student's every unit with its
 * AVETMISS status (outcome code, or none yet), dates, location, office use, the exception it finished as, and what would fail NAT validation.
 * Read-only; filters by course, status, problems and exceptions.
 */
// rule-policy: technical unit-completion-exceptions 2026-12-02 owner (UNIT-COMPLETION-EXCEPTIONS): the AVETMISS status filter values (AVETMISS outcome codes, or none); no value of its own.
const OUTCOMES: [string, string][] = [["", "Every status"], ["none", "No result yet"], ["20", "20 Competent"], ["30", "30 Not competent"], ["40", "40 Withdrawn"], ["41", "41 RTO closure"],
  ["51", "51 RPL granted"], ["52", "52 RPL not granted"], ["60", "60 Credit transfer"], ["70", "70 Continuing"], ["85", "85 Not yet started"]];
const day = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const field = "rounded-lg border border-background-300 bg-white px-3 py-2 text-sm";

export default function AvetmissUnitsReportPage() {
  const [courses, setCourses] = useState<RtoCourse[]>([]);
  const [courseId, setCourseId] = useState("");
  const [outcome, setOutcome] = useState("");
  const [search, setSearch] = useState("");
  const [problemsOnly, setProblemsOnly] = useState(false);
  const [exceptionsOnly, setExceptionsOnly] = useState(false);
  const [data, setData] = useState<AvetmissUnitsReport | null>(null);
  const [error, setError] = useState("");
  useEffect(() => { rto<RtoCourse[]>("course_list").then(setCourses).catch(() => undefined); }, []);
  useEffect(() => {
    let live = true;
    const t = window.setTimeout(() => {
      setError("");
      avetmissUnitsReport({ courseId: courseId || undefined, outcome: outcome || undefined, search: search.trim() || undefined, problemsOnly, exceptionsOnly, limit: 1000 })
        .then((d) => { if (live) setData(d); }).catch((e) => { if (live) setError(e instanceof Error ? e.message : "The report could not be read."); });
    }, 250);
    return () => { live = false; window.clearTimeout(t); };
  }, [courseId, outcome, search, problemsOnly, exceptionsOnly]);

  return <div className="mx-auto max-w-[1500px] space-y-4 pb-12" data-testid="avetmiss-units-report">
    <header>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">AVETMISS units</h1>
      <p className="text-sm text-foreground-500">Every student&rsquo;s every unit with its AVETMISS status, and anything that would fail NAT validation.</p>
    </header>
    {data ? <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
      {[["Units", data.total], ["With a NAT problem", data.withProblems], ["Finished as an exception", data.exceptions], ["No result yet", data.counts.none ?? 0]].map(([label, n]) =>
        <div key={label as string} className="rounded-xl border border-background-200 bg-white px-4 py-3"><p className="text-xs font-semibold uppercase text-foreground-500">{label}</p><p className="text-2xl font-bold text-foreground-950">{n}</p></div>)}
    </div> : null}
    <div className="flex flex-wrap items-center gap-2">
      <SearchableSelect aria-label="Course" className={field} value={courseId} onChange={(e) => setCourseId(e.target.value)}><option value="">Every course</option>{courses.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}</SearchableSelect>
      <SearchableSelect aria-label="AVETMISS status" className={field} value={outcome} onChange={(e) => setOutcome(e.target.value)}>{OUTCOMES.map(([v, l]) => <option key={v} value={v}>{l}{v && data?.counts[v] ? ` (${data.counts[v]})` : ""}</option>)}</SearchableSelect>
      <input aria-label="Search" className={field + " min-w-56 flex-1"} placeholder="Student, number or unit code" value={search} onChange={(e) => setSearch(e.target.value)} />
      <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={problemsOnly} onChange={(e) => setProblemsOnly(e.target.checked)} /> NAT problems only</label>
      <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={exceptionsOnly} onChange={(e) => setExceptionsOnly(e.target.checked)} /> Exceptions only</label>
    </div>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {!data ? (error ? null : <LoadingState variant="table" rows={6} columns={5} label="Loading the report" />) : !data.rows.length ? <p className="rounded-xl border border-background-200 bg-white p-6 text-center text-sm text-foreground-500">No units match.</p> :
      <div className="overflow-x-auto rounded-xl border border-background-200 bg-white"><table className="w-full min-w-[1100px] text-left text-sm">
        <thead className="bg-background-100 text-xs uppercase text-foreground-600"><tr><th className="p-2">Student</th><th className="p-2">Unit</th><th className="p-2">AVETMISS status</th><th className="p-2">Start</th><th className="p-2">End</th><th className="p-2">Location</th><th className="p-2">Office use</th><th className="p-2">NAT problems</th></tr></thead>
        <tbody>{data.rows.map((r) => <tr key={`${r.studentId}:${r.unitId}:${r.courseCode}`} className="border-t border-background-100 align-top">
          <td className="p-2"><Link to={`/admin/students/${r.studentId}`} className="font-semibold text-foreground-950 hover:text-primary-700">{r.name}</Link><div className="text-xs text-foreground-500">{[r.number, r.courseCode].filter(Boolean).join(" · ")}</div></td>
          <td className="p-2"><b>{r.unitCode}</b><div className="max-w-[220px] truncate text-xs text-foreground-500" title={r.unitName ?? ""}>{r.unitName}</div></td>
          <td className="p-2">{r.outcome ? <span className="font-semibold">{r.outcome}</span> : <span className="text-foreground-500">{r.hasRow ? "No result yet" : "No unit row"}</span>}
            {r.outcomeLabel ? <div className="text-xs text-foreground-500">{r.outcomeLabel}</div> : null}
            {exceptionBadges(r.kinds ? { kinds: r.kinds, axcelerateWaiting: false } : null).map((b) => <span key={b} className="mt-0.5 mr-1 inline-block rounded-full bg-violet-100 px-2 py-0.5 text-[11px] font-semibold text-violet-900">{b}</span>)}</td>
          <td className="whitespace-nowrap p-2">{day(r.start)}{!r.start && r.assignedStart ? <div className="text-xs text-foreground-500">planned {day(r.assignedStart)}</div> : null}</td>
          <td className="whitespace-nowrap p-2">{day(r.end)}{!r.end && r.assignedEnd ? <div className="text-xs text-foreground-500">planned {day(r.assignedEnd)}</div> : null}</td>
          <td className="p-2 text-xs">{r.location ?? "—"}</td>
          <td className="p-2 text-xs">{r.officeUse === "awaiting" ? <span className="font-semibold text-amber-800">Awaiting</span> : r.officeUse === "done" ? "Done" : "—"}</td>
          <td className="p-2">{r.problems.length ? <ul className="space-y-0.5 text-xs text-red-700">{r.problems.map((p) => <li key={p}>{p}</li>)}</ul> : <span className="text-xs text-green-700">OK</span>}</td>
        </tr>)}</tbody>
      </table></div>}
    {data && data.total > data.rows.length ? <p className="text-xs text-foreground-500">Showing {data.rows.length} of {data.total}: narrow the filters to see the rest (problems first).</p> : null}
  </div>;
}
