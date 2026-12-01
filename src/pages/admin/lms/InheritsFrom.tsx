// INHERITS-FROM (owner, 2026-12-01: "show something which shows each CoE Regular batch is inheriting its timetable from the CoE master calendar,
// the VoE Regular batch from the VoE master calendar, and the same for the CoE and VoE PreReq batches"): a strip on each batch page naming the
// master calendar the batch follows, its span, and a link to it.
import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { shortDate } from "@/pages/admin/lib/rto";

export default function InheritsFrom({ courseId, calendar, prereq = false }: { courseId: string; calendar: "coe" | "voe"; prereq?: boolean }) {
  const [span, setSpan] = useState<{ start: string | null; end: string | null } | null>(null);
  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.rpc("master_first_start", { p_course: courseId, p_calendar: calendar }),
      supabase.rpc("master_last_end", { p_course: courseId, p_calendar: calendar }),
    ]).then(([a, b]) => { if (live) setSpan({ start: (a.data as string | null) ?? null, end: (b.data as string | null) ?? null }); });
    return () => { live = false; };
  }, [courseId, calendar]);
  const cal = calendar === "coe" ? "CoE" : "VoE";
  const master = `Master ${cal}${prereq ? " PreReq" : ""} calendar`;
  const batch = `${cal}${prereq ? " PreReq" : " Regular"} batch`;
  const tone = calendar === "coe" ? "border-primary-200 bg-primary-50 text-primary-900" : "border-sky-200 bg-sky-50 text-sky-900";
  return <div className={`flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border px-3 py-2 text-sm ${tone}`} data-testid="inherits-from">
    <span className="inline-flex items-center gap-1.5 font-semibold"><i className="ri-git-branch-line" aria-hidden="true" />{batch}</span>
    <span className="text-xs">inherits its dates from</span>
    <Link to={`/admin/lms/master-calendar?course=${encodeURIComponent(courseId)}&load=${calendar}${prereq ? "-prereq" : ""}`} className="font-semibold underline decoration-dotted underline-offset-2 hover:decoration-solid">{master}</Link>
    <span className="text-xs">{span === null ? "…" : span.start ? <>{shortDate(span.start)} – {span.end ? shortDate(span.end) : "—"}{prereq ? `, a run at the start of each ${cal} master cycle` : ""}</> : `(not saved yet: save the ${cal} master calendar first)`}</span>
    <span className="text-xs opacity-80">· its week of classes (rooms, trainers, times) is set below</span>
  </div>;
}
