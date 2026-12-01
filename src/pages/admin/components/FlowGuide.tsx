import { useState } from "react";
import { Link, useLocation } from "react-router-dom";

// SIMPLE-UI (owner 2026-11-29: "admin don't understand flow how to use"): the course-to-certificate path as numbered steps, shown above
// the screens that belong to it. The current step is highlighted with one line on what to do there and a link to the next step. It can
// be hidden (remembered in this browser only) and shown again from the same place.
type Step = { n: number; label: string; to: string; match: RegExp; tip: string };
const STEPS: Step[] = [
  { n: 1, label: "Set up course", to: "/admin/course-fees", match: /^\/admin\/(course-fees|courses\/[^/]+\/[a-z]+)/,
    tip: "Open a course (or add one) and follow its steps: details, units, fees." },
  { n: 2, label: "Course calendar", to: "/admin/lms/master-calendar", match: /^\/admin\/lms\/master-calendar/,
    tip: "Choose the course and VoE or CoE, then set when each unit runs." },
  { n: 3, label: "Create classes", to: "/admin/lms/timetable-create", match: /^\/admin\/lms\/(timetable-create|timetable$)/,
    tip: "Choose the course and VoE or CoE, pick the week, room and trainer, then press Create classes." },
  { n: 4, label: "Enrol students", to: "/admin/applications", match: /^\/admin\/(applications|students)/,
    tip: "Set an application to Enrolled, or open a student and press Enrol in course. Units are placed automatically." },
  { n: 5, label: "Check placement", to: "/admin/lms/enrolments", match: /^\/admin\/(lms\/(enrolments|unit-batches)|qualifications)/,
    tip: "Pick a course, then a student: their units and batches. Anything flagged needs your decision." },
  { n: 6, label: "Attendance", to: "/admin/lms/attendance", match: /^\/admin\/lms\/attendance/,
    tip: "Choose the course, the unit batch and the class, then mark each student and press Save attendance." },
  { n: 7, label: "Results", to: "/admin/lms/results", match: /^\/admin\/(lms\/(results|assessments)|assessments)/,
    tip: "Choose the course and unit batch, then record each student's outcome." },
  { n: 8, label: "Certificates", to: "/admin/lms/completion", match: /^\/admin\/lms\/completion/,
    tip: "When every unit is achieved, press Issue certificate. Otherwise issue a Statement of attainment." },
];
const KEY = "skyline.flowGuide.hidden";
const readHidden = () => { try { return window.localStorage.getItem(KEY) === "1"; } catch { return false; } };
const writeHidden = (v: boolean) => { try { window.localStorage.setItem(KEY, v ? "1" : "0"); } catch { /* private mode: not remembered */ } };

export default function FlowGuide() {
  const { pathname } = useLocation();
  const [hidden, setHidden] = useState(readHidden);
  const current = STEPS.find((s) => s.match.test(pathname));
  if (!current) return null;
  const next = STEPS.find((s) => s.n === current.n + 1);
  const toggle = (v: boolean) => { setHidden(v); writeHidden(v); };
  if (hidden) {
    return (
      <div className="mb-3 flex justify-end">
        <button type="button" onClick={() => toggle(false)} className="inline-flex items-center gap-1 text-xs font-semibold text-primary-700 hover:underline">
          <i className="ri-route-line" aria-hidden="true" /> Show steps (step {current.n} of {STEPS.length})
        </button>
      </div>
    );
  }
  return (
    <nav aria-label="Steps from course to certificate" className="mb-4 rounded-xl border border-background-200 bg-background-50 px-3 py-2.5 shadow-sm">
      <ol className="flex items-center gap-1 overflow-x-auto pb-1 text-xs">
        {STEPS.map((s) => {
          const on = s.n === current.n;
          const done = s.n < current.n;
          return (
            <li key={s.n} className="flex shrink-0 items-center gap-1">
              <Link to={s.to} aria-current={on ? "step" : undefined}
                className={`inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 font-semibold transition ${on ? "bg-primary-500 text-white" : done ? "text-foreground-700 hover:bg-background-100" : "text-foreground-500 hover:bg-background-100"}`}>
                <span className={`flex h-5 w-5 items-center justify-center rounded-full text-[11px] ${on ? "bg-white/25" : done ? "bg-green-100 text-green-800" : "bg-background-200"}`}>
                  {done ? <i className="ri-check-line" aria-hidden="true" /> : s.n}
                </span>
                {s.label}
              </Link>
              {s.n < STEPS.length ? <i className="ri-arrow-right-s-line text-foreground-300" aria-hidden="true" /> : null}
            </li>
          );
        })}
      </ol>
      <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1.5 border-t border-background-200 pt-2 text-sm">
        <p className="min-w-0 flex-1 text-foreground-700"><strong className="text-foreground-900">Step {current.n}: </strong>{current.tip}</p>
        {next ? <Link to={next.to} className="inline-flex items-center gap-1 rounded-md border border-background-300 px-2.5 py-1 text-xs font-semibold text-foreground-800 hover:bg-background-100">
          Next: {next.label} <i className="ri-arrow-right-line" aria-hidden="true" /></Link> : null}
        <button type="button" onClick={() => toggle(true)} className="text-xs text-foreground-500 hover:underline">Hide steps</button>
      </div>
    </nav>
  );
}
