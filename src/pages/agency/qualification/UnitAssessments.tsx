// ASM-WINDOW (owner, 2026-12-04: "Allow student to start assessment from this also"): the Assessment cell of a unit in the student's own
// Units table: Start / End, Open / Not open yet / Closed, and Start (greyed out until it opens), Continue, Resubmit or View.
// rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
import { fmtDate, fmtDateTime } from "@/lib/assessment/api";
import type { MyUnitAssessment } from "./useMyUnitAssessments";

const action = (a: MyUnitAssessment) => {
  const last = a.attempts[a.attempts.length - 1];
  if (!last) return "Start";
  if (last.state === "draft") return "Continue";
  if (last.state === "returned") return "Resubmit";
  return "View";
};

/** The Assessment cell of a unit in the student's Units table. */
export default function UnitAssessments({ items, onOpen }: { items: MyUnitAssessment[]; onOpen: (assignmentId: string) => void }) {
  if (!items.length) return null;
  const now = Date.now();
  return <div className="mt-1 space-y-1" data-testid="unit-assessments">
    {items.map((a) => {
      const notOpen = now < new Date(a.availableFrom).getTime() && !a.attempts.length;
      // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
      const closed = a.status !== "open" || now > new Date(a.lateUntil ?? a.dueAt).getTime();
      const label = action(a);
      // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value.
      const tag = notOpen ? ["Not open yet", "bg-background-100 text-foreground-600"] : closed ? ["Closed", "bg-red-50 text-red-700"] : ["Open", "bg-green-100 text-green-800"];
      return <div key={a.assignmentId} className="rounded-md border border-background-200 bg-white px-1.5 py-1 text-[11px] leading-tight">
        {items.length > 1 ? <span className="block truncate font-semibold text-foreground-800" title={a.title}>{a.title}</span> : null}
        {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
        <span className="block whitespace-nowrap text-foreground-700">Start {fmtDate(a.availableFrom)} · End {fmtDate(a.dueAt)}
          <span className={`ml-1 rounded px-1 text-[10px] font-semibold uppercase ${tag[1]}`}>{tag[0]}</span></span>
        {/* // rule-policy: technical asm-window 2026-12-04 owner (ASM-WINDOW): the student's assessment period and its change; dates from the database, no configurable value. */}
        {notOpen ? <button type="button" disabled aria-disabled="true" title={`Opens ${fmtDateTime(a.availableFrom)}`} data-testid="unit-asm-start-disabled"
            className="mt-1 inline-flex cursor-not-allowed items-center gap-1 rounded-md bg-background-200 px-2 py-1 text-xs font-semibold text-foreground-500">
            <i className="ri-lock-line" aria-hidden="true" />Start</button>
          : closed && label === "Start" ? null
          : <button type="button" onClick={() => onOpen(a.assignmentId)} data-testid="unit-asm-open"
            className={`mt-1 inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs font-semibold ${label === "View" ? "border border-background-300 bg-white text-foreground-800 hover:bg-background-100" : "bg-primary-600 text-white hover:bg-primary-700"}`}>
            {label}<i className="ri-arrow-right-line" aria-hidden="true" /></button>}
      </div>;
    })}
  </div>;
}
