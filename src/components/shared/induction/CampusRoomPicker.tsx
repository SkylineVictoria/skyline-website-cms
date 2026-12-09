// INDUCTION-SESSIONS (owner 2026-12-09): the campus (from Locations) and room of an induction session, or of an induction signed on a
// staff device. Used by "Start induction session" (Students › Inductions) and "Start induction on this device" (application drawer).
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

export interface Campus { id: string; name: string }
export interface Room { id: string; name: string; locationId: string }
export interface CampusRoom { locationId: string; roomId: string | null; campus: string; room: string | null }

const SELECT = "w-full rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";

function useCampuses() {
  const [campuses, setCampuses] = useState<Campus[]>([]);
  const [rooms, setRooms] = useState<Room[]>([]);
  const [error, setError] = useState("");
  useEffect(() => {
    let live = true;
    void Promise.all([
      supabase.from("locations").select("id, name").eq("is_active", true).order("sort").order("name"),
      supabase.from("classrooms").select("id, name, location_id").eq("is_active", true).order("sort").order("name"),
    ]).then(([l, r]) => {
      if (!live) return;
      if (l.error || r.error) { setError((l.error ?? r.error)!.message); return; }
      setCampuses((l.data ?? []) as Campus[]);
      setRooms(((r.data ?? []) as { id: string; name: string; location_id: string }[]).map((x) => ({ id: x.id, name: x.name, locationId: x.location_id })));
    });
    return () => { live = false; };
  }, []);
  return { campuses, rooms, error };
}

export default function CampusRoomPicker({ value, onChange, idPrefix }: { value: CampusRoom | null; onChange: (value: CampusRoom | null) => void; idPrefix: string }) {
  const { campuses, rooms, error } = useCampuses();
  const roomsHere = rooms.filter((r) => r.locationId === value?.locationId);
  return <div className="grid gap-3 sm:grid-cols-2">
    <div>
      <label className={LABEL} htmlFor={`${idPrefix}-campus`}>Campus</label>
      <select id={`${idPrefix}-campus`} className={SELECT} value={value?.locationId ?? ""} data-testid={`${idPrefix}-campus`}
        onChange={(e) => { const c = campuses.find((x) => x.id === e.target.value); onChange(c ? { locationId: c.id, roomId: null, campus: c.name, room: null } : null); }}>
        <option value="">Choose the campus</option>
        {campuses.map((c) => <option key={c.id} value={c.id}>{c.name}</option>)}
      </select>
    </div>
    <div>
      <label className={LABEL} htmlFor={`${idPrefix}-room`}>Room</label>
      <select id={`${idPrefix}-room`} className={SELECT} value={value?.roomId ?? ""} disabled={!value} data-testid={`${idPrefix}-room`}
        onChange={(e) => { const r = roomsHere.find((x) => x.id === e.target.value); if (value) onChange({ ...value, roomId: r?.id ?? null, room: r?.name ?? null }); }}>
        <option value="">{roomsHere.length ? "Choose the room" : "No rooms on this campus"}</option>
        {roomsHere.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
      </select>
    </div>
    {error ? <p role="alert" className="text-sm text-red-700 sm:col-span-2">{error}</p> : null}
  </div>;
}
