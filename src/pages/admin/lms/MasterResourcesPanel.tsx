// MASTER-RESOURCES (owner, 2026-12-08): on the course's Trainers / Locations tab, the trainers (or rooms) its master calendars use. One not
// yet on the course's list is Suggested ("From the master calendar", Confirm adds it); Change replaces it everywhere at once (the master
// calendars and the future classes of the Regular batches from tomorrow, see swapMasterResource), after a confirmation.
// rule-policy: technical master-resources 2026-12-08 owner (MASTER-RESOURCES): display, confirm and the swap through existing RPCs; no configurable value.
import { useCallback, useEffect, useState } from "react";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { rto, type StaffOption } from "@/pages/admin/lib/rto";
import { courseTrainersList, courseTrainersSet, forgetCourseTrainers } from "@/pages/admin/lib/courseTrainers";
import { courseLocationsList, courseLocationsSet, forgetCourseLocations } from "@/pages/admin/lib/courseLocations";
import { CALENDAR_LABEL, masterResources, roomList, swapMasterResource, type MasterResources, type ResourceKind } from "@/pages/admin/lib/masterResources";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";
type Option = { id: string; label: string; locationId?: string | null };

export default function MasterResourcesPanel({ courseId, kind, canEdit, onChanged }: { courseId: string; kind: ResourceKind; canEdit: boolean; onChanged?: () => void }) {
  const [data, setData] = useState<MasterResources | null>(null);
  const [options, setOptions] = useState<Option[]>([]);
  const [listed, setListed] = useState<Set<string>>(new Set());
  const [changing, setChanging] = useState<{ from: string; to: string } | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [done, setDone] = useState("");

  const load = useCallback(async () => {
    setError("");
    const [res, opts, onList] = await Promise.all([
      masterResources(courseId),
      kind === "trainer"
        ? rto<StaffOption[]>("staff_list").then((l) => l.map((s) => ({ id: s.id, label: s.name }))).catch(() => [] as Option[])
        : roomList().then((l) => l.map((r) => ({ id: r.id, label: r.location ? `${r.name} · ${r.location}` : r.name, locationId: r.locationId }))).catch(() => [] as Option[]),
      kind === "trainer"
        // rule-policy: technical master-resources 2026-12-08 owner (MASTER-RESOURCES): reads and the swap through existing RPCs; no configurable value.
        ? courseTrainersList(courseId).then((l) => new Set(l.filter((t) => t.status === "confirmed").map((t) => t.staffId))).catch(() => new Set<string>())
        : courseLocationsList(courseId).then((l) => new Set([...l.theory, ...l.practical].filter((x) => x.status === "confirmed").map((x) => x.locationId))).catch(() => new Set<string>()),
    ]);
    setData(res); setOptions(opts); setListed(onList);
  }, [courseId, kind]);
  useEffect(() => { setData(null); void load().catch((e) => setError(e instanceof Error ? e.message : "The master calendar could not be read.")); }, [load]);

  const items = data ? (kind === "trainer" ? data.trainers : data.rooms) : [];
  if (!data || !items.length) return null;
  const labelOf = (id: string) => options.find((o) => o.id === id)?.label ?? (kind === "trainer" ? "Trainer" : "Room");
  const locationOf = (id: string) => options.find((o) => o.id === id)?.locationId ?? null;
  const onList = (id: string) => (kind === "trainer" ? listed.has(id) : !!locationOf(id) && listed.has(locationOf(id)!));
  const noun = kind === "trainer" ? "trainer" : "room";

  const confirm = async (id: string, practical: boolean) => {
    setBusy(id); setError("");
    try {
      if (kind === "trainer") { await courseTrainersSet(courseId, id, "confirmed"); forgetCourseTrainers(courseId); }
      else { const loc = locationOf(id); if (!loc) throw new Error("This room has no location."); await courseLocationsSet(courseId, loc, practical ? "practical" : "theory", "confirmed"); forgetCourseLocations(courseId); }
      await load(); onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); } finally { setBusy(""); }
  };
  const swap = async () => {
    if (!changing?.to || changing.to === changing.from) return;
    setBusy(changing.from); setError(""); setDone("");
    try {
      const r = await swapMasterResource(courseId, kind, changing.from, changing.to, data.sets);
      setDone(`${labelOf(changing.from)} replaced by ${labelOf(changing.to)} on ${r.calendars.map((c) => CALENDAR_LABEL[c]).join(", ") || "no"} master calendar${r.calendars.length === 1 ? "" : "s"}`
        + (r.batches ? ` and the future classes of ${r.batches} Regular batch${r.batches === 1 ? "" : "es"} (${r.classes} class${r.classes === 1 ? "" : "es"} from tomorrow).` : "."));
      setChanging(null); await load(); onChanged?.();
    } catch (e) { setError(e instanceof Error ? e.message : "Not changed."); } finally { setBusy(""); }
  };

  return <section className="mb-4 rounded-xl border border-background-200 bg-background-50 p-3" data-testid={`master-${kind}s`}>
    <h3 className="text-sm font-semibold text-foreground-900">From the master calendar</h3>
    <p className="mt-0.5 text-xs text-foreground-600">The {noun}s the course's master calendars use. Change replaces one everywhere: the master calendars and the future classes of the Regular batches.</p>
    <ul className="mt-2 space-y-2">
      {items.map((r) => <li key={r.id} className={`rounded-lg border p-2.5 ${onList(r.id) ? "border-background-200 bg-white" : "border-dashed border-amber-300 bg-amber-50/50"}`} data-testid={`master-${kind}-row`}>
        <div className="flex flex-wrap items-center gap-2">
          <span className="min-w-0 flex-1 text-sm font-semibold text-foreground-950">{labelOf(r.id)}
            <span className="ml-2 text-xs font-normal text-foreground-600">{r.calendars.map((c) => CALENDAR_LABEL[c]).join(" · ")}</span></span>
          {onList(r.id) ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">On the course's list</span>
            : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-semibold text-amber-900">Suggested</span>}
          {canEdit && !onList(r.id) ? <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={!!busy} onClick={() => void confirm(r.id, r.practical)}>
            <i className="ri-check-line" aria-hidden="true" />Confirm</button> : null}
          {canEdit ? <button type="button" className={`${btn} border border-background-300 bg-white text-foreground-800 hover:bg-background-100`} disabled={!!busy}
            onClick={() => setChanging(changing?.from === r.id ? null : { from: r.id, to: "" })} data-testid={`master-${kind}-change`}><i className="ri-swap-line" aria-hidden="true" />Change</button> : null}
        </div>
        {changing?.from === r.id ? <div className="mt-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-sm">
          <label className="text-xs font-semibold text-foreground-800">New {noun}
            <SearchableSelect value={changing.to} onChange={(e) => setChanging({ from: r.id, to: e.target.value })} className="mt-1 w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm">
              <option value="">Choose…</option>
              {options.filter((o) => o.id !== r.id).map((o) => <option key={o.id} value={o.id}>{o.label}</option>)}
            </SearchableSelect></label>
          <p className="mt-1.5 text-xs text-amber-950">Replaces {labelOf(r.id)} on the master calendars and on the Regular batches' classes from tomorrow. Past classes, PreReq and Catch-up batches stay as they are.</p>
          <div className="mt-2 flex justify-end gap-2">
            <button type="button" className={`${btn} border border-background-300 bg-white`} disabled={!!busy} onClick={() => setChanging(null)}>Cancel</button>
            <button type="button" className={`${btn} bg-amber-600 text-white hover:bg-amber-700`} disabled={!!busy || !changing.to} onClick={() => void swap()} data-testid={`master-${kind}-swap`}>
              {busy === r.id ? "Changing…" : `Change ${noun}`}</button>
          </div>
        </div> : null}
      </li>)}
    </ul>
    {/* // rule-policy: technical master-resources 2026-12-08 owner (MASTER-RESOURCES): reads and the swap through existing RPCs; no configurable value. */}
    {done ? <p role="status" className="mt-2 rounded-md border border-green-200 bg-green-50 px-3 py-1.5 text-sm text-green-800">{done}</p> : null}
    {error ? <p role="alert" className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-1.5 text-sm text-red-700">{error}</p> : null}
  </section>;
}
