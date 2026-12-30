// PREREQ-ON-DEMAND (owner 2026-12-09: "the student sees ONE timeline"): the student's PreReq run, the wait for the PreReq result and the
// Regular units in one list (student_timeline), in a drawer over the screen, for the student (portal) and for staff (the student page).
// rule-policy: technical prereq-on-demand 2026-12-09 owner (PREREQ-ON-DEMAND): read-only view of the placement; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import Drawer from "@/components/ui/Drawer";
import { InheritSign } from "@/components/ui/InheritSign";
import { useInheritSigns } from "@/components/ui/inheritSigns";

type Item = { kind: "prereq" | "regular" | "catch_up" | "waiting"; unitId?: string; code?: string; name?: string; start: string | null; end: string | null; batch?: string;
  status?: string; done?: boolean; label?: string; note?: string };
type Timeline = { waitingPrereq: boolean; nextRegularStart: string | null; items: Item[] };

const fmt = (d: string | null) => (d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
const TAG: Record<Item["kind"], { label: string; tone: string; icon: string }> = {
  prereq: { label: "PreReq", tone: "border-violet-300 bg-violet-50 text-violet-900", icon: "ri-flag-line" },
  regular: { label: "Regular", tone: "border-primary-300 bg-primary-50 text-primary-900", icon: "ri-book-open-line" },
  catch_up: { label: "Catch-up", tone: "border-sky-300 bg-sky-50 text-sky-900", icon: "ri-refresh-line" },
  waiting: { label: "Waiting", tone: "border-amber-300 bg-amber-50 text-amber-950", icon: "ri-hourglass-line" },
};

/** staff: show where each unit's dates come from (INHERIT-SIGNS, staff screens only; the student portal passes nothing). */
export function StudentTimelineList({ enrolmentId, staff = false }: { enrolmentId: string; staff?: boolean }) {
  const signs = useInheritSigns({ enrolment: staff ? enrolmentId : null });
  const [data, setData] = useState<Timeline | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    setData(null); setError("");
    // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): read-only timeline from student_timeline.
    supabase.rpc("student_timeline", { p_enrolment: enrolmentId }).then(({ data: d, error: e }) => {
      if (!live) return;
      if (e) setError(e.message); else setData(d as Timeline);
    });
    return () => { live = false; };
  }, [enrolmentId]);
  if (error) return <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>;
  if (!data) return <p className="text-sm text-foreground-500">Loading the timeline…</p>;
  const items = [...data.items].sort((a, b) => (a.start ?? "9999").localeCompare(b.start ?? "9999"));
  if (!items.length) return <p className="text-sm text-foreground-600">No units are placed yet.</p>;
  const now = today();
  return <ol className="relative space-y-2 border-l-2 border-background-200 pl-4" data-testid="student-timeline">
    {items.map((it, k) => {
      const t = TAG[it.kind];
      const past = !!it.end && it.end < now;
      return <li key={`${it.kind}-${it.code ?? ""}-${it.start ?? k}`} className="relative">
        <span className={`absolute -left-[1.4rem] top-2 h-3 w-3 rounded-full border-2 ${past ? "border-background-300 bg-background-200" : "border-primary-500 bg-white"}`} aria-hidden="true" />
        <div className={`rounded-lg border px-3 py-2 ${t.tone}`} data-testid={`timeline-${it.kind}`}>
          <p className="flex flex-wrap items-center gap-x-2 text-xs font-semibold uppercase tracking-wide"><i className={t.icon} aria-hidden="true" />{t.label}
            {it.done ? <span className="rounded-full bg-green-100 px-1.5 normal-case text-green-800">Finished</span> : null}</p>
          <p className="font-semibold">{it.kind === "waiting" ? it.label : `${it.code ?? ""}${it.name ? ` · ${it.name}` : ""}`}</p>
          <p className="text-sm">{fmt(it.start)} – {it.kind === "waiting" ? (it.end ? `next unit start ${fmt(it.end)}` : "the next unit start") : fmt(it.end)}{it.kind !== "waiting" && it.unitId ? <InheritSign sign={signs[it.unitId]} /> : null}{it.batch ? ` · ${it.batch}` : ""}</p>
          {it.note ? <p className="mt-0.5 text-xs">{it.note}</p> : null}
        </div>
      </li>;
    })}
  </ol>;
}

export default function StudentTimelineDrawer({ enrolmentId, title, onClose, staff = false }: { enrolmentId: string; title?: string; onClose: () => void; staff?: boolean }) {
  return <Drawer title={title ?? "Timeline"} onClose={onClose} width="narrow" testId="student-timeline-drawer">
    <StudentTimelineList enrolmentId={enrolmentId} staff={staff} />
  </Drawer>;
}
