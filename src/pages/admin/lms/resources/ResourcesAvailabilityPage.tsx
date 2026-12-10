// SLOT-STATES (owner, 2026-12-07: "a new Availability view next to the resource calendar: pick a room or trainer, then see a day/week
// timeline"). Resources › Availability: one room's or trainer's Booked / Shared / Free / Unavailable time (resource_availability).
// The pick is kept in the address (?kind=room|trainer&id=) so the view can be shared or reopened.
// rule-policy: technical slot-states 2026-12-07 owner (SLOT-STATES): display of resource_availability and the existing catch-up booking; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { useDataVersion } from "@/lib/liveData";
import { useSearchParams } from "react-router-dom";
import { Modal, SidePopups } from "@/pages/admin/components/ui";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import LmsUnitBatchesPage from "@/pages/admin/lms/LmsUnitBatchesPage";
import AvailabilityTimeline from "./AvailabilityTimeline";
import { Chips, Empty, ResourceHeader, field } from "./kit";

type Kind = "room" | "trainer";
interface Opt { id: string; name: string; group: string }

export default function ResourcesAvailabilityPage() {
  const [params, setParams] = useSearchParams();
  const kind: Kind = params.get("kind") === "trainer" ? "trainer" : "room";
  const id = params.get("id") ?? "";
  const [rooms, setRooms] = useState<Opt[]>([]);
  const [trainers, setTrainers] = useState<Opt[]>([]);
  const [booking, setBooking] = useState(false);
  const [error, setError] = useState("");
  const dataVersion = useDataVersion();

  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms")
      .then((l) => setRooms(l.flatMap((x) => x.rooms.map((r) => ({ id: r.id, name: r.name, group: x.name })))))
      .catch((e) => setError(e instanceof Error ? e.message : "Rooms could not be read."));
    rto<StaffOption[]>("staff_list")
      .then((l) => setTrainers(l.map((s) => ({ id: s.id, name: s.name, group: "Trainers" }))))
      .catch((e) => setError(e instanceof Error ? e.message : "Trainers could not be read."));
  }, [dataVersion]);

  const list = kind === "room" ? rooms : trainers;
  const groups = useMemo(() => [...new Set(list.map((o) => o.group))], [list]);
  const pick = (k: Kind, v: string) => setParams((p) => { const n = new URLSearchParams(p); n.set("kind", k); if (v) n.set("id", v); else n.delete("id"); return n; }, { replace: true });

  return <SidePopups><div className="mx-auto max-w-4xl space-y-4 px-0 pb-12" data-testid="resources-availability">
    <ResourceHeader icon="ri-layout-row-line" title="Availability"
      subtitle="Pick a room or trainer to see when it is booked, shared (pencilled, may be taken) or free." />
    <div className="flex flex-col gap-2 rounded-2xl border border-background-200 bg-white p-3 sm:flex-row sm:items-center">
      <Chips label="Show" value={kind} onChange={(k) => pick(k, "")}
        options={[{ id: "room", label: "Room", count: rooms.length }, { id: "trainer", label: "Trainer", count: trainers.length }]} />
      <SearchableSelect aria-label={kind === "room" ? "Room" : "Trainer"} className={`${field} sm:flex-1`} value={id} onChange={(e) => pick(kind, e.target.value)}
        data-testid="availability-pick">
        <option value="">{kind === "room" ? "Pick a room" : "Pick a trainer"}</option>
        {groups.map((g) => <optgroup key={g} label={g}>{list.filter((o) => o.group === g).map((o) => <option key={o.id} value={o.id}>{o.name}</option>)}</optgroup>)}
      </SearchableSelect>
    </div>
    {error ? <p className="rounded-xl bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
    {id ? <div className="rounded-2xl border border-background-200 bg-white p-3 sm:p-4">
      <AvailabilityTimeline key={`${kind}:${id}`} kind={kind} id={id} onBook={() => setBooking(true)} reload={dataVersion} />
    </div>
      : <Empty icon="ri-layout-row-line" title={kind === "room" ? "No room picked" : "No trainer picked"} text="Pick one above to see its day or week." />}
    {booking ? <Modal open title="Book a class: catch-up batches" width="max-w-6xl" onClose={() => setBooking(false)}><LmsUnitBatchesPage type="catchup" /></Modal> : null}
  </div></SidePopups>;
}
