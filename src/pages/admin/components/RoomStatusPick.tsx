// ROOM-STATUS-PICK (owner 2026-12-09: "Same with room too room without seats don't activate it also give me status drop down for student and
// room"): a room's Active / Inactive drop-down. Choosing Active for a room with no seats asks for the seats first ("Save seats and activate");
// Cancel leaves it Inactive. The database refuses an active room without seats too (ROOM-SEATS, 20261209411000).
// rule-policy: technical room-status-pick 2026-12-09 owner (ROOM-STATUS-PICK): status drop-down and seats prompt; the database decides. No configurable value.
import { useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import SearchableSelect from "@/components/ui/SearchableSelect";

// ROOM-SEATS-COURSES (owner 2026-12-10): where the screen passes onNeedsSetup, Active on a room without seats or without a course opens the
// room's own edit form instead (seats and courses are entered there); elsewhere the seats prompt stays.
export default function RoomStatusPick({ name, isActive, capacity, courses, onNeedsSetup, disabled, onSave }: {
  name: string; isActive: boolean; capacity: number | null; disabled?: boolean;
  /** The number of courses linked to the room, and what to do when it cannot be made active yet (no seats or no course). */
  courses?: number; onNeedsSetup?: () => void;
  /** Saves the change (and the seats when asked); throws with the database message when refused. */
  onSave: (patch: { isActive: boolean; capacity?: number }) => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [ask, setAsk] = useState<string | null>(null);
  const [error, setError] = useState("");

  const save = async (patch: { isActive: boolean; capacity?: number }) => {
    setBusy(true); setError("");
    try { await onSave(patch); setAsk(null); }
    catch (e) { setError(e instanceof Error ? e.message : "Not saved."); }
    finally { setBusy(false); }
  };
  const change = (next: string) => {
    const on = next === "active";
    if (on === isActive) return;
    // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value.
    if (on && onNeedsSetup && (!(capacity && capacity > 0) || courses === 0)) { setError(""); onNeedsSetup(); return; }
    if (on && !(capacity && capacity > 0)) { setError(""); setAsk(""); return; }
    // INACTIVE-PULLED (owner 2026-12-09): an inactive room is taken out of every upcoming class (the database does it).
    if (!on && !window.confirm(`Make ${name} inactive? It is taken out of every upcoming class and weekly timetable (those classes show "No room" until a room is picked). Past classes keep it.`)) return;
    void save({ isActive: on });
  };
  const seats = Number(ask ?? "");
  const seatsOk = Number.isInteger(seats) && seats >= 1 && seats <= 10000;

  return <span onClick={(e) => e.stopPropagation()} className="inline-flex flex-col items-start gap-0.5">
    <SearchableSelect aria-label={`Status of ${name}`} value={isActive ? "active" : "inactive"} disabled={disabled || busy} onChange={(e) => change(e.target.value)} data-testid="room-status"
      className={`cursor-pointer rounded-full border px-2.5 py-1 text-xs font-semibold ${isActive ? "border-accent-300 bg-accent-50 text-accent-900" : "border-background-300 bg-background-100 text-foreground-700"}`}>
      <option value="active">Active</option><option value="inactive">Inactive</option>
    </SearchableSelect>
    {error && ask === null ? <span role="alert" className="text-[11px] font-semibold text-red-700">{error}</span> : null}
    {ask !== null ? <Modal open title={`Seats in ${name}`} width="max-w-sm" closable={!busy} onClose={() => { if (!busy) setAsk(null); }}
      footer={<><Button variant="outline" disabled={busy} onClick={() => setAsk(null)}>Cancel (stay inactive)</Button>
        <Button disabled={busy || !seatsOk} onClick={() => void save({ isActive: true, capacity: seats })} data-testid="room-status-seats-save">{busy ? "Saving…" : "Save seats and activate"}</Button></>}>
      <p className="mb-2 text-sm text-foreground-700">A room is made active only with its number of seats.</p>
      {error ? <p role="alert" className="mb-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
      <label className="block text-xs font-semibold text-foreground-700">Seats
        <input autoFocus inputMode="numeric" value={ask} placeholder="e.g. 25" onChange={(e) => setAsk(e.target.value.replace(/\D/g, ""))}
          onKeyDown={(e) => { if (e.key === "Enter" && seatsOk && !busy) void save({ isActive: true, capacity: seats }); }}
          className="mt-1 block w-32 rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm font-normal" data-testid="room-status-seats" /></label>
    </Modal> : null}
  </span>;
}
