// COURSE-LOCATIONS (owner, 2026-12-08): the course setup's "Theory location" and "Practical location". Theory-kind locations are listed
// first for theory, practical-kind first for practical; practical is optional when the course's units have no practical hours. A pick is
// saved at once as the confirmed main location for that use (course_locations_set), so the room pickers that follow list its rooms first.
// rule-policy: technical course-locations 2026-12-08 owner (COURSE-LOCATIONS): two location pickers saved through course_locations_set; no configurable value.
import { useEffect, useState } from "react";
import { rtoFlow, type LocationRooms } from "@/pages/admin/lib/rto";
import { courseLocationsList, courseLocationsSet, forgetCourseLocations, type CourseLocations, type UseFor } from "@/pages/admin/lib/courseLocations";
import SearchableSelect from "@/components/ui/SearchableSelect";

const field = "mt-1 block w-full rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-normal";

export default function CourseLocationFields({ courseId, disabled = false }: { courseId: string; disabled?: boolean }) {
  const [locations, setLocations] = useState<LocationRooms[]>([]);
  const [data, setData] = useState<CourseLocations | null>(null);
  const [busy, setBusy] = useState<UseFor | "">("");
  const [msg, setMsg] = useState<{ tone: "ok" | "warn" | "error"; text: string } | null>(null);
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setLocations(l.filter((x) => x.id))).catch(() => setLocations([]));
    courseLocationsList(courseId).then(setData).catch(() => setData(null));
  }, [courseId]);

  const main = (u: UseFor) => data?.[u].find((l) => l.isMain && l.status === "confirmed")?.locationId ?? "";
  const save = async (u: UseFor, location: string) => {
    if (!location) return;
    setBusy(u); setMsg(null);
    try {
      const r = await courseLocationsSet(courseId, location, u, "confirmed", true);
      setData(r); forgetCourseLocations(courseId);
      setMsg(r.warning ? { tone: "warn", text: r.warning } : { tone: "ok", text: `${u === "theory" ? "Theory" : "Practical"} location saved.` });
    } catch (e) { setMsg({ tone: "error", text: e instanceof Error ? e.message : "Not saved." }); }
    finally { setBusy(""); }
  };
  const picker = (u: UseFor, label: string, hint: string) => {
    const same = locations.filter((l) => l.kind === u), other = locations.filter((l) => l.kind !== u);
    return <label className="text-sm font-semibold text-foreground-800">{label}
      <SearchableSelect className={field} value={main(u)} disabled={disabled || !!busy || !data} onChange={(e) => void save(u, e.target.value)} data-testid={`setup-location-${u}`}>
        <option value="">{data ? "Pick a location" : "Loading…"}</option>
        {same.length ? <optgroup label={u === "theory" ? "Theory locations" : "Practical locations"}>{same.map((l) => <option key={l.id!} value={l.id!}>{l.name}</option>)}</optgroup> : null}
        {other.length ? <optgroup label="Other locations">{other.map((l) => <option key={l.id!} value={l.id!}>{l.name} ({l.kind})</option>)}</optgroup> : null}
      </SearchableSelect>
      <span className="mt-1 block text-xs font-normal text-foreground-500">{busy === u ? "Saving…" : hint}</span></label>;
  };
  return <div className="space-y-2" data-testid="setup-locations">
    <div className="grid gap-3 sm:grid-cols-2">
      {picker("theory", "Theory location", "Theory and assessment classes; its rooms are offered first.")}
      {picker("practical", data?.practicalHours === false ? "Practical location (optional)" : "Practical location", data?.practicalHours === false ? "The units have no practical hours." : "Practical classes; its rooms are offered first.")}
    </div>
    {msg ? <p role={msg.tone === "error" ? "alert" : "status"} className={`text-xs ${msg.tone === "error" ? "text-red-700" : msg.tone === "warn" ? "text-amber-800" : "text-green-700"}`}>{msg.text}</p> : null}
  </div>;
}
