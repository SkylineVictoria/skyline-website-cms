// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-08): a batch holds no room or trainer until students join; then one room and one trainer are
// given for the student's classes (batch_soft_sync). This panel on the batch page shows the room and trainer the batch uses now (or "No
// students yet"), lets an Admin change the room, the trainer or both for the whole batch, from a date or for one class (with an optional
// swap with the class that has the new one then), and lists the classes still without a room or trainer ("Needs attention").
// Every change goes through batch_resources_set (BatchResourcesDialog): only free rooms and trainers can be picked, all or nothing, logged.
// rule-policy: technical resources-follow-students 2026-12-08 owner (RESOURCES-FOLLOW-STUDENTS): batch room and trainer view and change; the database checks each class. No configurable value.
import { rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import BatchResourcesDialog from "@/pages/admin/lms/BatchResourcesDialog";

type Cls = { id: string; session_date: string; start_time: string; end_time: string; room_id: string | null; trainer_id: string | null; soft: boolean; status: string };

const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const hm = (t: string) => t.slice(0, 5);
const today = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });

// rule-policy: technical no-staff-cards 2026-12-10 owner (NO-STAFF-CARDS): the trainer / room cards can be hidden; display only, no configurable value.
export default function BatchResourcesPanel({ batchId, canManage, onChanged, cards = true }: { batchId: string; canManage: boolean; onChanged?: () => void; cards?: boolean }) {
  const [batch, setBatch] = useState<{ room_id: string | null; default_trainer_id: string | null; calendar: string | null } | null>(null);
  const [classes, setClasses] = useState<Cls[] | null>(null);
  const [rooms, setRooms] = useState<{ id: string; name: string }[]>([]);
  const [staff, setStaff] = useState<StaffOption[]>([]);
  const [open, setOpen] = useState<"trainer" | "room" | null>(null);
  const [notice, setNotice] = useState("");
  const [fixing, setFixing] = useState<string | null>(null);
  const [showAll, setShowAll] = useState(false);

  // BATCH-DRAWER (owner 2026-12-09): class_sessions has no SELECT for the browser (by design); the direct read got 403 and the panel showed
  // "No students yet" on every batch. An Admin reads batch_resources_classes; other staff the read-only batch_drawer.
  const load = useCallback(async () => {
    if (canManage) {
      const { data } = await supabase.rpc("batch_resources_classes", { p_batch: batchId });
      const r = data as { roomId: string | null; trainerId: string | null; calendar: string | null; classes: Cls[] } | null;
      setBatch(r ? { room_id: r.roomId, default_trainer_id: r.trainerId, calendar: r.calendar } : { room_id: null, default_trainer_id: null, calendar: null });
      setClasses(r?.classes ?? []);
      return;
    }
    const { data } = await supabase.rpc("batch_drawer", { p_batch: batchId });
    const d = data as { roomId: string | null; trainerId: string | null; calendar: string | null;
      classes: { id: string; date: string; start: string; end: string; roomId: string | null; trainerId: string | null; soft: boolean; status: string; past: boolean }[] } | null;
    setBatch({ room_id: d?.roomId ?? null, default_trainer_id: d?.trainerId ?? null, calendar: d?.calendar ?? null });
    setClasses((d?.classes ?? []).filter((c) => !c.past && c.status === "scheduled" && c.date >= today())
      .map((c) => ({ id: c.id, session_date: c.date, start_time: c.start, end_time: c.end, room_id: c.roomId, trainer_id: c.trainerId, soft: c.soft, status: c.status })));
  }, [batchId, canManage]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: r.name === x.name ? r.name : `${r.name} · ${x.name}` }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then(setStaff).catch(() => undefined);
  }, []);

  const roomName = (id: string | null) => (id ? rooms.find((r) => r.id === id)?.name ?? "A room" : null);
  const trainerName = (id: string | null) => (id ? staff.find((t) => t.id === id)?.name ?? "A trainer" : null);
  const booked = useMemo(() => (classes ?? []).filter((c) => !c.soft), [classes]);
  const attention = booked.filter((c) => !c.room_id || !c.trainer_id);
  if (!classes || !batch) return null;
  const nowRoom = roomName(batch.room_id), nowTrainer = trainerName(batch.default_trainer_id);
  // NO-STAFF-CARDS (owner 2026-12-10: "no need here"): on the batch screen the trainer / room cards are off (the week's boxes change them);
  // what still needs attention shows alone.
  if (!cards && !attention.length && !notice && !open && !fixing) return null;
  return <section className="space-y-2 rounded-lg border border-background-200 bg-white p-3" data-testid="batch-resources-panel">
    {/* BATCH-STAFF-SIMPLE (owner 2026-12-09: "put Change next to trainer and also room so it's easy to change"): each line has its own Change. */}
    {!cards ? null : !booked.length ? <span className="inline-block rounded-full bg-background-100 px-2.5 py-0.5 text-xs font-semibold text-foreground-600" data-testid="batch-no-students">No students yet: trainer and room are given when the first student joins</span>
      // STAFF-CARDS (owner 2026-12-10: "make the UI a little better for the trainer / room and Change"): two cards side by side.
      : <div className="grid gap-2 sm:grid-cols-2">
        {([["trainer", "ri-user-star-line", "Trainer", nowTrainer], ["room", "ri-door-open-line", "Room", nowRoom]] as const).map(([k, icon, lbl, val]) =>
          <div key={k} className="flex items-center gap-3 rounded-lg border border-background-200 bg-background-50 px-3 py-2">
            <span className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-primary-100 text-primary-700"><i className={`${icon} text-lg`} aria-hidden="true" /></span>
            <span className="min-w-0 flex-1"><span className="block text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{lbl}</span>
              {val ? <b className="block truncate text-sm text-foreground-950">{val}</b> : <b className="text-sm text-amber-800">Not set</b>}</span>
            {canManage ? <button type="button" onClick={() => { setOpen(k); setNotice(""); }} data-testid={`batch-change-${k}`}
              className="inline-flex shrink-0 items-center gap-1 rounded-lg border border-background-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground-800 shadow-sm hover:border-primary-300 hover:text-primary-800"><i className="ri-edit-line" aria-hidden="true" />Change</button> : null}
          </div>)}
      </div>}
    {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the result of batch_resources_set shown as a notice. */}
    {notice ? <p role="status" className="rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-900">{notice}</p> : null}
    {attention.length ? <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950" data-testid="batch-needs-attention">
      <p className="font-semibold"><i className="ri-alert-line mr-1" aria-hidden="true" />Needs attention: {attention.length} class{attention.length === 1 ? " has" : "es have"} students but no {attention.some((c) => !c.room_id) && attention.some((c) => !c.trainer_id) ? "room or trainer" : attention.some((c) => !c.room_id) ? "room" : "trainer"} (nothing was free)</p>
      {/* ATTENTION-FOLDED (owner 2026-12-10: "properly show the calendar view with the error"): on the batch screen the list is folded; the
          week's boxes below show which classes miss a trainer or room. */}
      {!cards ? <p className="mt-0.5">From {fmt(attention[0].session_date)}. Pick a trainer and room in the week&rsquo;s red boxes below.{" "}
        <button type="button" className="font-semibold underline" onClick={() => setShowAll((v) => !v)}>{showAll ? "Hide the classes" : "Show the classes"}</button></p> : null}
      {cards || showAll ? <ul className="mt-1.5 space-y-1">{attention.slice(0, 30).map((c) => <li key={c.id} className="flex flex-wrap items-center gap-2">
        <span className="font-semibold">{fmt(c.session_date)} {hm(c.start_time)}–{hm(c.end_time)}</span>
        <span>{!c.room_id && !c.trainer_id ? "No room, no trainer" : !c.room_id ? "No room" : "No trainer"}</span>
        {canManage ? <button type="button" className="ml-auto rounded-md border border-amber-300 bg-white px-2 py-0.5 font-semibold text-amber-900 hover:bg-amber-100" onClick={() => setFixing(c.id)}>Fix</button> : null}
      </li>)}</ul> : null}
      {attention.length > 30 && (cards || showAll) ? <p className="mt-1">…and {attention.length - 30} more. {cards ? "Use Change room / trainer above for many at once." : "Use the week's red boxes below for many at once."}</p> : null}
    </div> : null}
    {open || fixing ? <BatchResourcesDialog batchId={batchId} sessionId={fixing} only={fixing ? undefined : open ?? undefined} onClose={() => { setOpen(null); setFixing(null); }}
      onDone={(msg) => { setOpen(null); setFixing(null); setNotice(msg); void load(); onChanged?.(); }} /> : null}
  </section>;
}
