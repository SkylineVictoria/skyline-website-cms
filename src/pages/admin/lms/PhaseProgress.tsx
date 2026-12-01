import { formatQualificationDate } from "@/lib/qualification";

/**
 * PHASE-PROGRESS (owner, 2026-12-01: "a proper progress bar"; "show the same phase progress bar on the intake calendar"): one bar for a student's
 * units, split into Finished, Prerequisite, Regular, Next cycle, Catch-up and Not scheduled, each with its count and dates, and the expected
 * finish (the last placed unit's end). Used by Enrolments › Full calendar and Cohort / Intake › Full calendar.
 */
type PhaseUnit = { state: "finished" | "placed" | "missing" | string; label: string; start?: string | null; end?: string | null };

const PHASES = [["done", "Finished", "bg-green-600"], ["prereq", "Prerequisite", "bg-violet-500"], ["regular", "Regular", "bg-primary-500"],
  ["next", "Next cycle", "bg-indigo-400"], ["catch", "Catch-up", "bg-sky-400"], ["missing", "Not scheduled", "bg-red-400"]] as const;

/** The phase of a unit, from the labels both calendars use. */
const phaseOf = (u: PhaseUnit) => u.state === "finished" ? "done" : u.state === "missing" ? "missing"
  : u.label === "Prerequisite" ? "prereq" : u.label === "Catch-up" ? "catch"
  : ["Regular", "This intake", "Placed"].includes(u.label) ? "regular" : "next";

const fmtD = (d: string | null | undefined) => (d ? formatQualificationDate(d) : "—");

export default function PhaseProgress({ units, compact = false }: { units: PhaseUnit[]; compact?: boolean }) {
  const total = units.length;
  const done = units.filter((u) => u.state === "finished").length;
  const phases = PHASES.map(([id, label, bar]) => {
    const list = units.filter((u) => phaseOf(u) === id);
    const starts = list.map((u) => u.start).filter((x): x is string => !!x).sort();
    const ends = list.map((u) => u.end).filter((x): x is string => !!x).sort();
    return { id, label, bar, count: list.length, from: id === "done" ? null : starts[0] ?? null, to: id === "done" ? null : ends[ends.length - 1] ?? null };
  });
  const finishBy = units.filter((u) => u.state === "placed").map((u) => u.end).filter((x): x is string => !!x).sort().pop() ?? null;
  const missing = units.filter((u) => u.state === "missing").length;
  return <div className="space-y-1" data-testid="phase-progress">
    <div className={`flex w-full overflow-hidden rounded-full bg-background-200 ${compact ? "h-2" : "h-3"}`} role="progressbar" aria-valuemin={0} aria-valuemax={total} aria-valuenow={done} aria-label="Units finished">
      {phases.map((p) => p.count ? <div key={p.id} className={`h-full ${p.bar}`} style={{ width: `${(p.count / Math.max(total, 1)) * 100}%` }} title={`${p.label}: ${p.count}`} /> : null)}
    </div>
    <ul className={`flex flex-wrap gap-x-4 gap-y-1 text-foreground-700 ${compact ? "text-[11px]" : "text-xs"}`}>
      {phases.filter((p) => p.count).map((p) => <li key={p.id} className="flex items-center gap-1.5">
        <span className={`inline-block h-2.5 w-2.5 rounded-sm ${p.bar}`} aria-hidden="true" /><b>{p.label}</b> {p.count}
        {p.from ? <span className="text-foreground-500">· {fmtD(p.from)} – {fmtD(p.to)}</span> : null}</li>)}
      {finishBy ? <li className="ml-auto font-semibold text-foreground-900">Expected finish {fmtD(finishBy)}{missing ? " (not counting units without a class)" : ""}</li> : null}
    </ul>
  </div>;
}
