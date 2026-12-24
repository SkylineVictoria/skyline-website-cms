import { useEffect, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { useDataVersion } from "@/lib/liveData";
import { dayText, nextStarts, type NextStart, type NextStarts } from "@/pages/agency/lib/intakes";

// COURSE-END-DATE (owner 2026-12-24): the starts of a later course: real unit starts of its own calendar in the 12 months after the course
// before it ends. The first one at least 14 days after is suggested and chosen; staff also see the earlier ones (at least 7 days after).
// A unit already running is never joined. No start: the message says to extend the calendar.
// rule-policy: technical course-end-date 2026-12-24 owner (COURSE-END-DATE): the database works the dates out and lists the starts; no configurable value here.

export default function NextStartSelect({ id, courseId, side, after, previous, value, onChange, className, load }: {
  id: string; courseId: string | null; side: "coe" | "voe";
  /** The end of the course before it; null while that course has no start yet. */
  after: string | null; previous: string; value: string;
  onChange: (start: NextStart | null) => void; className: string;
  /** Another source of the list (the student page asks for the student's own latest course). */
  load?: () => Promise<NextStarts>;
}) {
  const version = useDataVersion();
  const [list, setList] = useState<NextStarts | null>(null);
  const [error, setError] = useState("");
  const ready = Boolean(courseId && (after || load));
  const key = [courseId ?? "", side, after ?? ""].join("|");
  useEffect(() => { setList(null); }, [key]);
  useEffect(() => {
    if (!ready || !courseId) return;
    let live = true;
    (load ? load() : nextStarts(courseId, side, after as string)).then((next) => {
      if (!live) return;
      setList(next); setError("");
      const kept = next.starts.find((start) => start.joinDate === value);
      if (value && !kept) onChange(null);
      if (!kept) { const first = next.starts.find((start) => start.joinDate === next.suggested); if (first) onChange(first); }
    }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : "The starts could not be loaded."); });
    return () => { live = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- the list follows the course, the side and the end before it
  }, [key, ready, version]);
  const label = (start: NextStart) => `${dayText(start.startsOn)} · ${start.gapDays} days after${start.joinDate === list?.suggested ? " (suggested)" : start.suggested ? "" : " (earlier than suggested)"}`;
  return (
    <div>
      <SearchableSelect id={id} className={className} value={value} disabled={!ready || !list?.starts.length} data-testid={id}
        onChange={(e) => onChange(list?.starts.find((start) => start.joinDate === e.target.value) ?? null)}>
        <option value="">{!courseId ? "Choose the course first" : !ready ? `Choose the start of ${previous} first` : !list && !error ? "Loading starts…" : list?.starts.length ? "Choose a start" : "No start"}</option>
        {(list?.starts ?? []).map((start) => <option key={start.joinDate + (start.intakeId ?? "")} value={start.joinDate}>{label(start)}</option>)}
      </SearchableSelect>
      {list && !list.starts.length && list.message ? <p role="alert" className="mt-1 text-xs text-red-700" data-testid={`${id}-none`}>{list.message}</p> : null}
      {error ? <p role="alert" className="mt-1 text-xs text-red-700">{error}</p> : null}
    </div>
  );
}
