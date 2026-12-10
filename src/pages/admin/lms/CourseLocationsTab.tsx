// COURSE-LOCATIONS (owner, 2026-12-08): the course's Locations tab, in two sections, "Theory and assessment" and "Practical".
// Suggested (from class history) rows are confirmed or removed; one confirmed location per section is the main one (star); removed ones fold
// under "Removed" with Restore; Add location lists the matching kind first and warns when the kind differs (still allowed).
// rule-policy: technical course-locations 2026-12-08 owner (COURSE-LOCATIONS): display and course_locations_set calls; no configurable value.
import { useCallback, useEffect, useState } from "react";
import MasterResourcesPanel from "@/pages/admin/lms/MasterResourcesPanel";
import LoadingState from "@/components/ui/LoadingState";
import { rtoFlow, shortDate, type LocationRooms } from "@/pages/admin/lib/rto";
import { SourceBadge, SuggestedTag } from "@/pages/admin/lib/courseTrainersUi";
import { courseLocationsList, courseLocationsSet, forgetCourseLocations, type CourseLocation, type CourseLocations, type UseFor } from "@/pages/admin/lib/courseLocations";

const btn = "inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold disabled:opacity-50";
const KIND = (k: string | null) => <span className={`rounded-full px-2 py-0.5 text-[11px] font-semibold ${k === "practical" ? "bg-orange-50 text-orange-800 ring-1 ring-orange-200" : "bg-indigo-50 text-indigo-800 ring-1 ring-indigo-200"}`}>{k === "practical" ? "Practical" : k === "theory" ? "Theory" : "No kind"}</span>;

function Section({ useFor, title, rows, locations, canEdit, busy, onSet, note }: {
  useFor: UseFor; title: string; rows: CourseLocation[]; locations: LocationRooms[]; canEdit: boolean; busy: string;
  onSet: (location: string, useFor: UseFor, status: "confirmed" | "removed" | null, main?: boolean | null) => void; note?: string;
}) {
  const [adding, setAdding] = useState("");
  const [showRemoved, setShowRemoved] = useState(false);
  const live = rows.filter((r) => r.status !== "removed"), removed = rows.filter((r) => r.status === "removed");
  const listed = new Set(live.map((r) => r.locationId));
  const choices = locations.filter((l) => l.id && !listed.has(l.id));
  const same = choices.filter((l) => l.kind === useFor), other = choices.filter((l) => l.kind !== useFor);
  const pick = locations.find((l) => l.id === adding);
  const row = (r: CourseLocation) => <li key={r.locationId} data-testid="course-location-row" data-status={r.status}
    className={`rounded-xl border p-3 ${r.status === "suggested" ? "border-dashed border-amber-300 bg-amber-50/50" : r.status === "removed" ? "border-background-200 bg-background-50 opacity-80" : "border-background-200 bg-white"}`}>
    <div className="flex flex-wrap items-start gap-2">
      <div className="min-w-0 flex-1">
        <p className="flex flex-wrap items-center gap-1.5 text-sm font-semibold text-foreground-950">
          {r.isMain ? <i className="ri-star-fill text-amber-500" title="Main location" aria-label="Main location" /> : null}{r.name}{KIND(r.kind)}
          {!r.active ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">Inactive</span> : null}
        </p>
        <p className="mt-0.5 text-xs text-foreground-600">{r.rooms} room{r.rooms === 1 ? "" : "s"} · {r.classesHeld} class{r.classesHeld === 1 ? "" : "es"} held · last {r.lastUsed ? shortDate(r.lastUsed) : "never"}</p>
        {r.kind && r.kind !== useFor && r.status !== "removed" ? <p className="mt-0.5 text-xs text-amber-800"><i className="ri-alert-line mr-1" aria-hidden="true" />A {r.kind} location, used here for {useFor} classes.</p> : null}
        <div className="mt-1 flex flex-wrap items-center gap-1.5"><SourceBadge source={r.source} />
          {r.status === "suggested" ? <><SuggestedTag /><span className="text-xs text-amber-900">Suggested from history</span></>
            : r.status === "confirmed" ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-[11px] font-semibold text-green-800">Confirmed</span>
            : <span className="rounded-full bg-background-200 px-2 py-0.5 text-[11px] font-semibold text-foreground-600">Removed</span>}</div>
      </div>
      {canEdit ? <div className="flex flex-wrap gap-1.5">
        {r.status === "suggested" ? <>
          <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={!!busy} onClick={() => onSet(r.locationId, useFor, "confirmed")}><i className="ri-check-line" aria-hidden="true" />Confirm</button>
          <button type="button" className={`${btn} border border-background-300 hover:bg-background-100`} disabled={!!busy} onClick={() => onSet(r.locationId, useFor, "removed")}>Remove</button></>
          : r.status === "confirmed" ? <>
          <button type="button" aria-pressed={r.isMain} title={r.isMain ? "Main location (tap to unset)" : "Make main location"} className={`${btn} border ${r.isMain ? "border-amber-400 bg-amber-50 text-amber-900" : "border-background-300 hover:bg-background-100"}`}
            disabled={!!busy} onClick={() => onSet(r.locationId, useFor, null, !r.isMain)}><i className={r.isMain ? "ri-star-fill text-amber-500" : "ri-star-line"} aria-hidden="true" />Main</button>
          <button type="button" className={`${btn} border border-background-300 hover:bg-background-100`} disabled={!!busy} onClick={() => onSet(r.locationId, useFor, "removed")}>Remove</button></>
          : <button type="button" className={`${btn} border border-background-300 hover:bg-background-100`} disabled={!!busy} onClick={() => onSet(r.locationId, useFor, "confirmed")}><i className="ri-arrow-go-back-line" aria-hidden="true" />Restore</button>}
      </div> : null}
    </div>
  </li>;
  return <section className="space-y-2" data-testid={`course-locations-${useFor}`}>
    <h3 className="text-sm font-semibold text-foreground-900">{title}</h3>
    {note ? <p className="text-xs text-foreground-500">{note}</p> : null}
    {canEdit ? <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
      <select aria-label={`Add ${useFor} location`} className="w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm sm:flex-1" value={adding} onChange={(e) => setAdding(e.target.value)} data-testid={`course-location-add-${useFor}`}>
        <option value="">Add location…</option>
        {same.length ? <optgroup label={useFor === "practical" ? "Practical locations" : "Theory locations"}>{same.map((l) => <option key={l.id!} value={l.id!}>{l.name}</option>)}</optgroup> : null}
        {other.length ? <optgroup label="Other locations">{other.map((l) => <option key={l.id!} value={l.id!}>{l.name} ({l.kind})</option>)}</optgroup> : null}
      </select>
      <button type="button" className={`${btn} justify-center bg-primary-600 py-2 text-sm text-white hover:bg-primary-700`} disabled={!adding || !!busy}
        onClick={() => { const id = adding; setAdding(""); onSet(id, useFor, "confirmed"); }}><i className="ri-add-line" aria-hidden="true" />Add location</button>
    </div> : null}
    {pick && pick.kind !== useFor ? <p className="text-xs text-amber-800" role="status"><i className="ri-alert-line mr-1" aria-hidden="true" />{pick.name} is a {pick.kind} location. You can still add it for {useFor} classes.</p> : null}
    {live.length ? <ul className="space-y-2">{live.map(row)}</ul>
      : <p className="rounded-xl border border-dashed border-background-300 px-3 py-4 text-center text-sm text-foreground-500">No locations yet. Add one, or they appear here once classes are booked.</p>}
    {removed.length ? <div>
      <button type="button" aria-expanded={showRemoved} onClick={() => setShowRemoved((v) => !v)} className="flex items-center gap-1 text-sm font-semibold text-foreground-700">
        <i className={showRemoved ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} aria-hidden="true" />Removed ({removed.length})</button>
      {showRemoved ? <ul className="mt-2 space-y-2">{removed.map(row)}</ul> : null}
    </div> : null}
  </section>;
}

// rule-policy: technical extras-tidy 2026-12-08 owner (EXTRAS-TIDY): the setup step hides the intro line; no configurable value.
export default function CourseLocationsTab({ courseId, canEdit, onChanged, compact = false }: { courseId: string; canEdit: boolean; onChanged?: () => void; /** EXTRAS-TIDY: no intro line (the setup step has its own hint). */ compact?: boolean }) {
  const [data, setData] = useState<CourseLocations | null>(null);
  const [locations, setLocations] = useState<LocationRooms[]>([]);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [warning, setWarning] = useState("");

  const load = useCallback(() => {
    setError("");
    courseLocationsList(courseId).then(setData).catch((e) => { setData({ courseId, practicalHours: false, theory: [], practical: [] }); setError(e instanceof Error ? e.message : "Locations could not be read."); });
  }, [courseId]);
  useEffect(() => { setData(null); load(); }, [load]);
  useEffect(() => { if (canEdit) rtoFlow<LocationRooms[]>("locations_rooms").then(setLocations).catch(() => setLocations([])); }, [canEdit]);

  const set = async (location: string, useFor: UseFor, status: "confirmed" | "removed" | null, main: boolean | null = null) => {
    setBusy(location); setError(""); setWarning("");
    try { const r = await courseLocationsSet(courseId, location, useFor, status, main); setData(r); setWarning(r.warning ?? ""); forgetCourseLocations(courseId); onChanged?.(); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(""); }
  };

  if (data === null) return <LoadingState variant="list" rows={4} label="Loading locations" />;
  const toReview = [...data.theory, ...data.practical].filter((r) => r.status === "suggested").length;
  const active = locations.filter((l) => l.id);
  return <div className="space-y-4" data-testid="course-locations">
    {compact ? (toReview ? <p className="text-xs font-semibold text-amber-900">{toReview} to review.</p> : null) : <p className="text-sm text-foreground-600">Where this course's classes are held. Suggested ones come from aXcelerate and Skyline class history; confirm the right ones and star the main one.{toReview ? <b className="text-amber-900"> {toReview} to review.</b> : null}</p>}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <MasterResourcesPanel courseId={courseId} kind="room" canEdit={canEdit} onChanged={() => { load(); onChanged?.(); }} />
    {warning ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-sm text-amber-900">{warning}</p> : null}
    <Section useFor="theory" title="Theory and assessment" rows={data.theory} locations={active} canEdit={canEdit} busy={busy} onSet={(...a) => void set(...a)} />
    <Section useFor="practical" title="Practical" rows={data.practical} locations={active} canEdit={canEdit} busy={busy} onSet={(...a) => void set(...a)}
      note={data.practicalHours ? undefined : "This course's units have no practical hours, so a practical location is optional."} />
  </div>;
}
