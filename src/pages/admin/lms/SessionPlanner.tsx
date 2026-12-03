// SESSION-PLANNER (owner, 2026-12-03: "in session planning put AI help in creating the batch"; chose the built-in planner): suggests a
// week of sessions for the hours a week asked, from the rooms and trainers Bookings show as free (autoWeek); the admin changes anything after.
import { useState } from "react";
import { autoWeek, type WeekAvailability, type WeekRow } from "@/pages/admin/lib/weekClasses";

// rule-policy: technical session-planner 2026-12-03 owner (SESSION-PLANNER): a suggested week from free rooms and trainers; the admin sets the hours a week. No configurable value.
export default function SessionPlanner({ av, onWeek, disabled = false, initialHours = 8 }: { av: WeekAvailability; onWeek: (week: WeekRow[]) => void; disabled?: boolean; initialHours?: number }) {
  const [hours, setHours] = useState(initialHours);
  const [note, setNote] = useState("");
  const suggest = () => {
    const w = autoWeek(av, hours);
    // rule-policy: technical session-planner 2026-12-03 owner (SESSION-PLANNER): a suggested week from free rooms and trainers; no configurable value.
    if (!w.length) { setNote("No free room and trainer were found: try fewer hours a week."); return; }
    const got = w.reduce((n, x) => n + (Number(x.end.slice(0, 2)) * 60 + Number(x.end.slice(3, 5)) - Number(x.start.slice(0, 2)) * 60 - Number(x.start.slice(3, 5))) / 60, 0);
    // rule-policy: technical session-planner 2026-12-03 owner (SESSION-PLANNER): a suggested week from free rooms and trainers; no configurable value.
    setNote(got < hours ? `Only ${got} h a week are free; the rest could not be placed.` : "");
    onWeek(w);
  };
  return <div className="flex flex-wrap items-center gap-2 rounded-lg border border-primary-200 bg-primary-50/60 px-3 py-2 text-xs" data-testid="session-planner">
    <i className="ri-magic-line text-primary-700" aria-hidden="true" /><b className="text-primary-900">Session planner</b>
    {/* // rule-policy: technical session-planner 2026-12-03 owner (SESSION-PLANNER): a suggested week from free rooms and trainers; no configurable value. */}
    <label className="inline-flex items-center gap-1">hours a week<input type="number" min={1} max={40} value={hours} onChange={(e) => setHours(Math.max(1, Math.min(40, Number(e.target.value) || 1)))}
      className="w-14 rounded border border-background-300 bg-white px-1 py-0.5 text-center" /></label>
    <button type="button" disabled={disabled || !av.loaded} onClick={suggest} className="rounded-md bg-primary-600 px-2.5 py-1 font-semibold text-white hover:bg-primary-700 disabled:opacity-50">
      {av.loaded ? "Suggest sessions" : "Reading Bookings…"}</button>
    <span className="text-foreground-600">{note || "picks free rooms and trainers from Bookings; change anything after."}</span>
  </div>;
}
