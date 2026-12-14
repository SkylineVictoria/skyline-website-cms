// BATCH-RESCHEDULE (owner 2026-12-14): the active rooms and staff the Reschedule drawer lists.
import { useEffect, useState } from "react";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";

export type Pick = { id: string; name: string };

/** Active rooms and staff for the Reschedule drawer's lists. */
export function useRoomsStaff(): { rooms: Pick[]; staff: Pick[] } {
  const [rooms, setRooms] = useState<Pick[]>([]); const [staff, setStaff] = useState<Pick[]>([]);
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then((s) => setStaff(s.map((x) => ({ id: x.id, name: x.name })))).catch(() => undefined);
  }, []);
  return { rooms, staff };
}

