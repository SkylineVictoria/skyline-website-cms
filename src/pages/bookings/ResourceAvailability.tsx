// Bookings › Availability › Rooms / Trainers: one room's or trainer's weekly hours and time off, kept in the same Bookings
// tables as everyone's. The timetable only uses a room or trainer inside these hours; blue tags show the classes already there.
import { useEffect, useState } from "react";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Select } from "@/pages/admin/components/ui";
import type { AvailabilityRow, RoomAvailability as Data, TimeOffRow } from "@/lib/bookingApi";
import { HoursCard, TimeOffCard } from "./AvailabilityCards";

export interface ResourceOption { id: string; name: string; group: string; detail: string }
export interface ResourceKind {
  noun: "room" | "trainer";
  load: (id: string) => Promise<Data & { ownPage?: boolean }>;
  save: (id: string, availability: AvailabilityRow[], timeOff: TimeOffRow[]) => Promise<Data & { ownPage?: boolean }>;
  empty: string;
}

  // rule-policy: technical availability-only Free and booked time per day, from the weekly hours and the classes already booked.
const mins = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const hhmm = (m: number) => `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
const hrs = (m: number) => `${Math.round((m / 60) * 10) / 10} h`;
/** A day's free time: its hours minus the booked classes (overlaps merged). */
// rule-policy: technical availability-only Free time is the weekly hours minus the booked classes, shown per day on Bookings › Availability.
function freeTimes(hours: AvailabilityRow[], booked: { startTime: string; endTime: string }[]) {
  const taken = booked.map((b) => [mins(b.startTime), mins(b.endTime)] as [number, number]).sort((a, b) => a[0] - b[0]);
  const free: { start: string; end: string }[] = [];
  let freeMin = 0, bookedMin = 0;
  for (const h of hours) {
    let from = mins(h.start); const to = mins(h.end);
    for (const [s, e] of taken) {
      if (e <= from || s >= to) continue;
      if (s > from) { free.push({ start: hhmm(from), end: hhmm(s) }); freeMin += s - from; }
      bookedMin += Math.min(e, to) - Math.max(s, from);
      from = Math.max(from, e);
    }
    if (to > from) { free.push({ start: hhmm(from), end: hhmm(to) }); freeMin += to - from; }
  }
  return { free, freeMin, bookedMin };
}

// rule-policy: technical resources-group 2026-12-04 owner (RESOURCES-GROUP): display of existing data and actions; no configurable value.
export default function ResourceAvailability({ kind, options, canEdit, initial, onSaved, onError, single = false }: {
  kind: ResourceKind; options: ResourceOption[]; canEdit: boolean; initial?: string | null;
  /** RESOURCES-GROUP: opened for one room or trainer (its popup): no picker. */
  single?: boolean;
  onSaved: (message: string) => void; onError: (e: unknown) => void;
}) {
  const [id, setId] = useState(initial && options.some((o) => o.id === initial) ? initial : options[0]?.id ?? "");
  const [data, setData] = useState<(Data & { ownPage?: boolean }) | null>(null);
  const [rows, setRows] = useState<AvailabilityRow[]>([]);
  const [off, setOff] = useState<TimeOffRow[]>([]);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const show = (d: Data & { ownPage?: boolean }) => { setData(d); setRows(d.availability); setOff(d.timeOff); };
  const { load, save: saveIt } = kind;

  useEffect(() => {
    if (!id) return;
    let active = true;
    setData(null); setFailed(false);
    load(id).then((d) => { if (active) show(d); }).catch((e) => { if (active) { setFailed(true); onError(e); } });
    return () => { active = false; };
  }, [id, load, onError]);

  const current = options.find((o) => o.id === id);
  const save = async () => {
    setBusy(true);
    try { show(await saveIt(id, rows, off.filter((o) => o.start && o.end))); onSaved(`${current?.name ?? "The"} availability was saved.`); }
    catch (e) { onError(e); } finally { setBusy(false); }
  };
  if (!options.length) return <p className="text-sm text-foreground-600">{kind.empty}</p>;

  const label = kind.noun === "room" ? "Room" : "Trainer";
  const groups = [...new Set(options.map((o) => o.group))];
  return (
    <div className="space-y-5">
      {single ? null : <label className="flex flex-wrap items-center gap-2 text-sm font-medium text-foreground-900">{label}
        <Select className="w-auto min-w-[16rem]" value={id} onChange={(e) => setId(e.target.value)}>
          {groups.map((g) => <optgroup key={g} label={g}>{options.filter((o) => o.group === g).map((o) => (
            <option key={o.id} value={o.id}>{o.name}{o.detail ? ` · ${o.detail}` : ""}</option>
          ))}</optgroup>)}
        </Select>
      </label>}
      {!canEdit ? <p className="rounded-md border border-background-200 bg-background-100 px-3 py-2 text-sm text-foreground-700">Only an RTO Manager can change {kind.noun} availability.</p> : null}
      {data && kind.noun === "trainer" ? <p className="text-sm text-foreground-600">{data.ownPage
        ? "These are the trainer's own Bookings hours: they see and can change the same hours under Availability › Me."
        : "The trainer has no booking page yet. These hours become theirs when they open Bookings."}</p> : null}
      {!data ? (failed ? null : <LoadingState variant="panel" label="Loading availability" />) : <>
        <HoursCard rows={rows} onChange={setRows} readOnly={!canEdit} emptyLabel={kind.noun === "room" ? "Closed" : "Not available"}
          title={<>Weekly hours <span className="ml-2 rounded bg-primary-50 px-1.5 py-0.5 align-middle text-xs font-bold text-primary-700">{current?.name}</span></>}
          intro={rows.length
            // rule-policy: technical availability-only Explains the weekly hours: days without hours are closed; free and booked time are tagged.
            ? `A day without hours means the ${kind.noun} ${kind.noun === "room" ? "is closed" : "does not teach"}. Green tags are free time, blue tags are classes already ${kind.noun === "room" ? "in the room" : "taught"}.`
            // rule-policy: technical availability-only A room or trainer without weekly hours is not offered for classes (batch weeks follow Bookings).
            : `No hours set: the ${kind.noun} is not offered for classes until you add hours.`}
          extra={(weekday) => {
            // FREE-AND-BOOKED (owner, 2026-12-01: "show free hours and also which hours are booked"): each day's booked classes (blue) and
            // the free time left inside its hours (green), with the day's totals.
            // SLOT-STATES (owner, 2026-12-07): a pencilled intake (no students yet) does not block; it is shown amber, dashed, apart.
            const dayUses = data.bookings.filter((b) => b.weekday === weekday);
            const uses = dayUses.filter((b) => !b.tentative), pencilled = dayUses.filter((b) => b.tentative);
            const { free, freeMin, bookedMin } = freeTimes(rows.filter((r) => r.weekday === weekday), uses);
            if (!dayUses.length && !free.length) return null;
            return <div className="space-y-1.5">
              <p className="text-xs text-foreground-600"><b className="text-green-800">Free {hrs(freeMin)}</b> · <b className="text-indigo-800">Booked {hrs(bookedMin)}</b></p>
              <div className="flex flex-wrap gap-1.5">
                {free.map((f, i) => <span key={"f" + i} className="rounded border border-green-300 bg-green-50 px-2 py-0.5 text-xs font-medium text-green-800">Free {f.start}–{f.end}</span>)}
                {uses.map((b, i) => (
                  <span key={i} title={`${b.courseCode} ${b.intake} · ${b.startDate} – ${b.endDate ?? "open"} · ${b.type}`}
                    className="rounded border border-indigo-300 bg-indigo-50 px-2 py-0.5 text-xs font-medium text-indigo-800">Booked {b.startTime}–{b.endTime} · {b.intake} · {b.courseCode}</span>
                ))}
                {pencilled.map((b, i) => (
                  <span key={"p" + i} data-testid="booking-pencilled" title={`No students yet · may be taken. ${b.courseCode} ${b.intake} · ${b.startDate} – ${b.endDate ?? "open"}`}
                    className="inline-flex items-center gap-1 rounded border border-dashed border-amber-400 bg-amber-50 px-2 py-0.5 text-xs font-medium text-amber-900">
                    <i className="ri-pencil-line" aria-hidden="true" />Pencilled {b.startTime}–{b.endTime} · {b.intake} · {b.courseCode}</span>
                ))}
              </div>
            </div>;
          }} />
        <TimeOffCard rows={off} onChange={setOff} readOnly={!canEdit}
          notePlaceholder={kind.noun === "room" ? "Reason, e.g. Renovation" : "Reason, e.g. Leave"}
          intro={kind.noun === "room" ? "Days the room cannot be used. Refused if classes are already in the room on those days."
            : "Days the trainer cannot teach. Refused if they already teach classes on those days."} />
        {canEdit ? <Button disabled={busy} onClick={() => void save()}>{busy ? "Saving…" : "Save availability"}</Button> : null}
      </>}
    </div>
  );
}
