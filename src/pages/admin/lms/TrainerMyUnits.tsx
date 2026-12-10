import { useDataChanged } from "@/lib/liveData";
import LoadingState from "@/components/ui/LoadingState";
import Drawer from "@/components/ui/Drawer";
import { lazy, Suspense, useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

const UnitResourcesPanel = lazy(() => import("./UnitResourcesPanel"));
// TRAINER-UNIT-RESOURCES (owner 2026-12-07: "allow trainer to add all files in the appropriate folder for units so students can read them;
// same like admin, trainer should be able to upload resources and assessments"): the units the signed-in trainer teaches
// (trainer_my_units); a unit opens in a drawer over this screen with the same Resources panel as the Admin view: Upload ZIP package /
// Add files into a chosen folder (Learning Materials, Assessments, Self-Assessment, Assessor Resources), show / hide, move and delete.
type MyUnit = { unitId: string; unitCode: string; unitName: string; courseId: string; courseCode: string | null; courseName: string | null; files: number };
export default function TrainerMyUnits({ title = "My units: resources and assessments" }: { title?: string }) {
  const [units, setUnits] = useState<MyUnit[] | null>(null);
  const [error, setError] = useState("");
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState<MyUnit | null>(null);
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("trainer_my_units");
    if (e) { setError(e.message); return; }
    setUnits((data ?? []) as MyUnit[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const shown = useMemo(() => (units ?? []).filter((u) => !query || `${u.unitCode} ${u.unitName} ${u.courseCode ?? ""} ${u.courseName ?? ""}`.toLowerCase().includes(query.toLowerCase())), [units, query]);
  const byCourse = useMemo(() => {
    const m = new Map<string, MyUnit[]>();
    for (const u of shown) { const k = [u.courseCode, u.courseName].filter(Boolean).join(" · ") || "Course"; m.set(k, [...(m.get(k) ?? []), u]); }
    return [...m.entries()];
  }, [shown]);
  return <section className="overflow-hidden rounded-2xl border border-background-200 bg-white shadow-sm" data-testid="trainer-my-units">
    <header className="flex items-center gap-2 border-b border-background-200 px-4 py-3">
      <h2 className="font-heading text-base font-semibold text-foreground-950">{title}</h2>
      {units ? <span className="ml-auto rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-700">{units.length}</span> : null}
    </header>
    {error ? <p role="alert" className="px-4 py-3 text-sm text-red-700">{error}</p> : null}
    {!units && !error ? <p className="px-4 py-4 text-sm text-foreground-500">Loading your units…</p> : null}
    {units && units.length > 6 ? <div className="border-b border-background-100 px-4 py-2"><input aria-label="Find a unit" placeholder="Find a unit" value={query} onChange={(e) => setQuery(e.target.value)} className="w-full rounded-md border border-background-300 px-2.5 py-1.5 text-sm" /></div> : null}
    {units && !units.length ? <p className="px-4 py-4 text-sm text-foreground-500">No units are assigned to you yet. When you are the trainer of a class or batch unit, it appears here.</p> : null}
    {byCourse.length ? <div className="max-h-[28rem] divide-y divide-background-100 overflow-y-auto">{byCourse.map(([course, list]) => <div key={course} className="px-4 py-2.5">
      <p className="text-xs font-semibold uppercase tracking-wide text-foreground-500">{course}</p>
      <ul className="mt-1 space-y-1">{list.map((u) => <li key={u.unitId}>
        <button type="button" data-testid="trainer-unit-open" onClick={() => setOpen(u)} className="flex w-full flex-wrap items-center gap-2 rounded-md px-1.5 py-1 text-left text-sm hover:bg-background-50">
          <span className="font-semibold text-foreground-950">{u.unitCode}</span><span className="text-foreground-700">{u.unitName}</span>
          <span className="ml-auto rounded-full bg-background-100 px-2 py-0.5 text-xs text-foreground-700">{u.files} file{u.files === 1 ? "" : "s"}</span>
        </button></li>)}</ul></div>)}</div> : null}
    {open ? <Drawer title={`${open.unitCode} ${open.unitName}`} onClose={() => { setOpen(null); void load(); }} width="wide" testId="trainer-unit-drawer">
      <Suspense fallback={<LoadingState variant="cards" rows={2} label="Loading the unit" />}>
        <UnitResourcesPanel courseId={open.courseId} unitId={open.unitId} canManage={false} canEdit trainerUpload onReview={() => {}} />
      </Suspense>
    </Drawer> : null}
  </section>;
}
