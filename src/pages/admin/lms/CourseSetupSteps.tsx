// COURSE-SETUP-ORDER (owner 2026-12-18): a new course is set up in one fixed order: import from Training.gov.au, units, hours, calendar,
// payment plan, publish. Each step's drawer shows this bar: what the step is for and what comes next. A later step can't be opened
// before the earlier ones are finished: clicking it says which step to finish first.
// rule-policy: technical course-setup-order 2026-12-18 owner (COURSE-SETUP-ORDER): the order of the course setup steps; no configurable value.
import { useState } from "react";

export const SETUP_STEPS = [
  { n: 1, name: "Import", what: "import the qualification from Training.gov.au (Sync courses)" },
  { n: 2, name: "Units", what: "choose the units: the core units and the electives its packaging rules need" },
  { n: 3, name: "Hours", what: "set the nominal hours (Your RTO hours) for each unit" },
  { n: 4, name: "Calendar", what: "create the master calendars: start date, cycles, holidays and the unit schedule" },
  // COURSE-FEES-PAYMENTS-STEPS (owner 2026-12-22: "make it step 5 as course fees and step 6 as course payments and publish").
  { n: 5, name: "Course fees", what: "set the tuition fee and the non-tuition fees" },
  { n: 6, name: "Payment plan", what: "set the course's payment plans for the tuition fee" },
  // rule-policy: technical course-fees-payments-steps 2026-12-22 owner (COURSE-FEES-PAYMENTS-STEPS): display / design data; no configurable value.
  { n: 7, name: "Publish", what: "check everything and make the course live on the website and the enrolment form" },
] as const;

/** current: the step on screen (2-6); reached: the furthest step that may be opened (the first one not finished). */
export default function CourseSetupSteps({ current, reached, onGo }: { current: number; reached: number; onGo?: (n: number) => void }) {
  const [blocked, setBlocked] = useState("");
  const step = SETUP_STEPS[current - 1];
  const next = SETUP_STEPS[current];
  const go = (n: number) => {
    if (n === current) return;
    if (n === 1) { setBlocked("Step 1 (Import) is done: the course came from Training.gov.au."); return; }
    if (n > reached || n === 7) {
      const first = SETUP_STEPS[Math.min(reached, current) - 1] ?? step;
      setBlocked(n === 7 && reached >= 6 ? "Publish comes last: press Publish the course on step 6 once a payment plan is set."
        : `Finish step ${first.n} (${first.name}) first: the steps go in order.`);
      return;
    }
    setBlocked("");
    onGo?.(n);
  };
  return <div className="space-y-2 rounded-lg border border-primary-100 bg-primary-50/60 px-3 py-2" data-testid="course-setup-steps">
    <ol className="flex flex-wrap gap-1" aria-label="Course setup steps">
      {SETUP_STEPS.map((s) => {
        const done = s.n < current || s.n === 1;
        const open = s.n <= reached && s.n !== 7;
        return <li key={s.n}><button type="button" onClick={() => go(s.n)} aria-current={s.n === current ? "step" : undefined}
          className={`inline-flex items-center gap-1 rounded-full border px-2.5 py-1 text-xs font-semibold ${s.n === current ? "border-primary-600 bg-primary-600 text-white"
            : done ? "border-primary-200 bg-white text-primary-800" : open ? "border-background-300 bg-white text-foreground-700" : "border-background-200 bg-background-100 text-foreground-400"}`}>
          {done && s.n !== current ? <i className="ri-check-line" aria-hidden="true" /> : <span className="tabular-nums">{s.n}</span>}{s.name}</button></li>;
      })}
    </ol>
    <p className="text-sm text-foreground-800"><b>Step {step.n} of {SETUP_STEPS.length}</b> — {step.what}.{next ? <> Next: {next.name.toLowerCase()}.</> : null}</p>
    {blocked ? <p role="alert" className="rounded-md bg-amber-50 px-2 py-1 text-xs font-medium text-amber-900">{blocked}</p> : null}
  </div>;
}
