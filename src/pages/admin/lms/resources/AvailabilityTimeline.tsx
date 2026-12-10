// SLOT-STATES (owner, 2026-12-07: "room and trainer availability with three slot states: Free, Shared (may be taken), Booked"). One room's or
// trainer's day or week (resource_availability, read only; Admins and RTO Managers): Booked = a batch with students holds it; Shared = only
// batches with no students yet are pencilled in (they keep it only if a student joins first); Free = inside the open hours, nothing there;
// Unavailable = closed or time off. Mobile first: one row per slot, the time on the left.
// rule-policy: technical slot-states 2026-12-07 owner (SLOT-STATES): display of resource_availability; the database confirms rooms. No configurable value.
import { useEffect, useMemo, useState } from "react";
import { Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { addDays, mondayOf, rto, rtoFlow, todayIso, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";

type Kind = "coe" | "voe" | "prereq" | "catch_up";
export interface AvClass { id: string; start: string; end: string; batchId: string | null; batchName: string | null; kind: Kind; students: number; tentative: boolean; roomId: string | null; trainerId: string | null }
interface AvBlock { start: string; end: string; state: "booked" | "shared"; classes: AvClass[] }
interface AvDay { date: string; timeOff: string | null; blocks: AvBlock[] }
export interface Availability { name: string; capacity: number | null; openHours: { weekday: number; start: string; end: string }[]; days: AvDay[] }
type Slot = { date: string; start: number; end: number } & ({ state: "free" } | { state: "unavailable"; note: string } | { state: "booked" | "shared"; block: AvBlock });

const toMin = (t: string) => { const [h, m] = t.split(":").map(Number); return h * 60 + (m || 0); };
const clock = (m: number) => { const h = Math.floor(m / 60), mm = m % 60; return `${h % 12 || 12}${mm ? `:${String(mm).padStart(2, "0")}` : ""}${h < 12 ? "am" : "pm"}`; };
const dayLong = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { weekday: "long", day: "numeric", month: "short", timeZone: "UTC" });
const sunday0 = (iso: string) => new Date(`${iso}T00:00:00Z`).getUTCDay();
const KIND_LABEL: Record<Kind, string> = { coe: "Regular · CoE", voe: "Regular · VoE", prereq: "PreReq", catch_up: "Catch-up" };
// rule-policy: technical slot-states 2026-12-07 owner (SLOT-STATES): "open any time" (no hours set) is drawn from 7am to 10pm; display only.
const ANY_TIME = { start: 7 * 60, end: 22 * 60 };
const HATCH = { backgroundImage: "repeating-linear-gradient(135deg, rgba(120,120,130,0.18) 0 6px, transparent 6px 12px)" };

/** The day's slots in time order: free and unavailable time around the booked and shared blocks. */
function daySlots(av: Availability, d: AvDay): Slot[] {
  const blocks = [...d.blocks].sort((a, b) => a.start.localeCompare(b.start));
  const taken: Slot[] = blocks.map((b) => ({ date: d.date, start: toMin(b.start), end: toMin(b.end), state: b.state, block: b }));
  if (d.timeOff !== null) {
    const lo = Math.min(ANY_TIME.start, ...taken.map((t) => t.start)), hi = Math.max(ANY_TIME.end, ...taken.map((t) => t.end));
    return [{ date: d.date, start: lo, end: hi, state: "unavailable", note: d.timeOff || "Time off" }, ...taken];
  }
  const wd = sunday0(d.date);
  const open = av.openHours.length ? av.openHours.filter((h) => h.weekday === wd).map((h) => ({ start: toMin(h.start), end: toMin(h.end) })).sort((a, b) => a.start - b.start) : [ANY_TIME];
  if (!open.length) return [{ date: d.date, start: ANY_TIME.start, end: ANY_TIME.end, state: "unavailable", note: "Closed" }, ...taken];
  const free: Slot[] = [];
  for (const o of open) {
    let from = o.start;
    for (const t of taken) { if (t.end <= from || t.start >= o.end) continue; if (t.start > from) free.push({ date: d.date, start: from, end: t.start, state: "free" }); from = Math.max(from, t.end); }
    if (from < o.end) free.push({ date: d.date, start: from, end: o.end, state: "free" });
  }
  return [...free, ...taken].sort((a, b) => a.start - b.start || a.end - b.end);
}

export function SlotLegend() {
  return <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-foreground-700" data-testid="slot-legend">
    <span className="inline-flex items-center gap-1.5"><span className="grid h-4 w-5 place-items-center rounded bg-violet-600 text-[10px] text-white"><i className="ri-lock-line" aria-hidden="true" /></span>Booked</span>
    <span className="inline-flex items-center gap-1.5"><span className="grid h-4 w-5 place-items-center rounded border border-dashed border-amber-500 bg-amber-100 text-[10px] text-amber-800"><i className="ri-pencil-line" aria-hidden="true" /></span>Shared · may be taken</span>
    <span className="inline-flex items-center gap-1.5"><span className="h-4 w-5 rounded border border-emerald-400 bg-white" />Free</span>
    <span className="inline-flex items-center gap-1.5"><span className="h-4 w-5 rounded border border-background-300" style={HATCH} />Unavailable</span>
  </div>;
}

/** A room's or trainer's day / week of slots. `onBook` is called by "Book anyway" on a shared slot. */
/** `onSetDay` (TRAINER-HOURS-HERE): a free or unavailable slot, or the day's "Set hours", opens the day's hours editor; `reload` refetches. */
// rule-policy: technical trainer-hours-here 2026-12-10 owner (TRAINER-HOURS-HERE): display and existing actions; no configurable value.
export default function AvailabilityTimeline({ kind, id, onBook, onSetDay, reload = 0 }: { kind: "room" | "trainer"; id: string; onBook?: (slot: { date: string; start: string; end: string }) => void; onSetDay?: (date: string) => void; reload?: number }) {
  const [span, setSpan] = useState<"day" | "week">(typeof window !== "undefined" && window.matchMedia?.("(max-width: 640px)").matches ? "day" : "week");
  const [anchor, setAnchor] = useState(todayIso());
  const from = span === "day" ? anchor : mondayOf(anchor), to = span === "day" ? anchor : addDays(mondayOf(anchor), 6);
  const [av, setAv] = useState<Availability | null>(null);
  const [error, setError] = useState("");
  const [picked, setPicked] = useState<Slot | null>(null);
  const [flash, setFlash] = useState("");
  const [note, setNote] = useState("");
  // names for the booked detail: the trainer of a room's class, the room of a trainer's class
  const [names, setNames] = useState<Record<string, string>>({});
  useEffect(() => {
    if (kind === "room") rto<StaffOption[]>("staff_list").then((l) => setNames(Object.fromEntries(l.map((s) => [s.id, s.name])))).catch(() => undefined);
    else rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setNames(Object.fromEntries(l.flatMap((x) => x.rooms.map((r) => [r.id, `${r.name} · ${x.name}`]))))).catch(() => undefined);
  }, [kind]);
  useEffect(() => {
    let live = true;
    setAv(null); setError("");
    void supabase.rpc("resource_availability", { p_kind: kind, p_id: id, p_from: from, p_to: to }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); return; }
      setAv(data as Availability);
    });
    return () => { live = false; };
  }, [kind, id, from, to, reload]);
  const days = useMemo(() => (av?.days ?? []).map((d) => ({ d, slots: av ? daySlots(av, d) : [] })), [av]);
  const other = (c: AvClass) => (kind === "room" ? (c.trainerId ? names[c.trainerId] ?? "Trainer" : "No trainer") : (c.roomId ? names[c.roomId] ?? "Room" : "No room"));
  const key = (s: Slot) => `${s.date}|${s.start}`;
  const go = (n: number) => { setPicked(null); setNote(""); setAnchor(addDays(anchor, span === "day" ? n : 7 * n)); };
  // "Find a free slot": the first free time as long as the shared one, from it onwards in what is shown
  const findFree = (s: Slot) => {
    const len = s.end - s.start;
    const next = days.flatMap((x) => x.slots).find((x) => x.state === "free" && x.end - x.start >= len && (x.date > s.date || (x.date === s.date && x.start >= s.end)))
      ?? days.flatMap((x) => x.slots).find((x) => x.state === "free" && x.end - x.start >= len);
    setPicked(null);
    if (!next) { setNote(`No free ${Math.round(len / 6) / 10} h slot ${span === "day" ? "this day" : "this week"}: try the next ${span}.`); return; }
    setNote(""); setFlash(key(next));
    window.setTimeout(() => document.querySelector(`[data-slot="${key(next)}"]`)?.scrollIntoView({ behavior: "smooth", block: "center" }), 30);
    window.setTimeout(() => setFlash(""), 2500);
  };

  const row = (s: Slot) => {
    const time = <span className="w-[4.6rem] shrink-0 pt-1.5 text-right text-[11px] font-semibold tabular-nums leading-tight text-foreground-600">{clock(s.start)}<br /><span className="font-normal text-foreground-400">{clock(s.end)}</span></span>;
    const ring = flash === key(s) ? "ring-2 ring-emerald-500 ring-offset-1" : "";
    let body;
    // rule-policy: technical trainer-hours-here 2026-12-10 owner (TRAINER-HOURS-HERE): display and existing actions; no configurable value.
    const setHint = onSetDay ? <span className="ml-auto inline-flex items-center gap-1 text-xs font-semibold text-primary-700"><i className="ri-time-line" aria-hidden="true" />Set hours</span> : null;
    if (s.state === "free") body = onSetDay
      ? <button type="button" onClick={() => onSetDay(s.date)} className={`flex min-h-[2.5rem] flex-1 items-center rounded-lg border border-emerald-400 bg-white px-3 text-left text-sm font-semibold text-emerald-800 hover:bg-emerald-50 ${ring}`} data-testid="slot-free">Free{setHint}</button>
      : <div className={`flex min-h-[2.5rem] flex-1 items-center rounded-lg border border-emerald-400 bg-white px-3 text-sm font-semibold text-emerald-800 ${ring}`} data-testid="slot-free">Free</div>;
    else if (s.state === "unavailable") body = onSetDay
      ? <button type="button" onClick={() => onSetDay(s.date)} className="flex min-h-[2.5rem] flex-1 items-center rounded-lg border border-background-300 px-3 text-left text-sm text-foreground-600 hover:border-primary-300" style={HATCH} data-testid="slot-unavailable">Unavailable · {s.note}{setHint}</button>
      : <div className="flex min-h-[2.5rem] flex-1 items-center rounded-lg border border-background-300 px-3 text-sm text-foreground-600" style={HATCH} data-testid="slot-unavailable">Unavailable · {s.note}</div>;
    else if (s.state === "booked") {
      // a batch with students holds the time; empty batches pencilled at the same time stay visible as an amber tag (they move if needed)
      const c = s.block.classes.filter((x) => !x.tentative), pen = s.block.classes.length - c.length, first = c[0];
      const st = c.reduce((n, x) => n + x.students, 0);
      body = <button type="button" onClick={() => setPicked(s)} data-testid="slot-booked" className="flex min-h-[2.5rem] flex-1 items-start gap-2 rounded-lg bg-violet-600 px-3 py-2 text-left text-sm text-white shadow-sm hover:bg-violet-700">
        <i className="ri-lock-line mt-0.5" aria-hidden="true" />
        <span className="min-w-0 flex-1"><b className="block truncate">{first?.batchName ?? "Class"}{c.length > 1 ? ` +${c.length - 1}` : ""}</b>
          <span className="block truncate text-xs text-violet-100">{st} student{st === 1 ? "" : "s"} · {first ? other(first) : ""}</span>
          {pen ? <span className="mt-1 inline-flex items-center gap-1 rounded border border-dashed border-amber-300 bg-amber-50 px-1.5 text-[11px] font-semibold text-amber-900" data-testid="slot-booked-pencilled">
            <i className="ri-pencil-line" aria-hidden="true" />{pen} pencilled · moves if needed</span> : null}</span></button>;
    } else {
      const n = s.block.classes.length;
      body = <button type="button" onClick={() => setPicked(s)} data-testid="slot-shared" className="flex min-h-[2.5rem] flex-1 items-start gap-2 rounded-lg border-2 border-dashed border-amber-400 bg-amber-50 px-3 py-2 text-left text-sm text-amber-950 hover:bg-amber-100">
        <i className="ri-pencil-line mt-0.5 text-amber-700" aria-hidden="true" />
        <span className="min-w-0"><b className="block">Shared · {n} pencilled</b><span className="block text-xs text-amber-800">No students yet · may be taken</span></span></button>;
    }
    return <li key={key(s)} data-slot={key(s)} className="flex items-stretch gap-2">{time}{body}</li>;
  };

  return <div className="space-y-3" data-testid="availability-timeline">
    <div className="flex flex-wrap items-center gap-2">
      <div className="flex rounded-lg bg-background-200 p-0.5 text-xs font-semibold">{(["day", "week"] as const).map((v) => <button key={v} type="button" aria-pressed={span === v}
        onClick={() => { setSpan(v); setPicked(null); }} className={`rounded-md px-3 py-1 ${span === v ? "bg-white text-foreground-950 shadow-sm" : "text-foreground-600"}`}>{v === "day" ? "Day" : "Week"}</button>)}</div>
      <div className="flex items-center rounded-lg border border-background-300 bg-white text-sm">
        <button type="button" aria-label={`Previous ${span}`} onClick={() => go(-1)} className="grid h-8 w-8 place-items-center"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
        <button type="button" onClick={() => { setAnchor(todayIso()); setPicked(null); }} className="px-1 text-xs font-semibold">{span === "day" ? dayLong(from) : `${dayLong(from).replace(/^\w+ /, "")} – ${dayLong(to).replace(/^\w+ /, "")}`}</button>
        <button type="button" aria-label={`Next ${span}`} onClick={() => go(1)} className="grid h-8 w-8 place-items-center"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
      </div>
    </div>
    <SlotLegend />
    {note ? <p role="status" className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900">{note}</p> : null}
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p>
      : !av ? <LoadingState variant="list" rows={4} label="Loading availability" />
      : <div className="space-y-4">{days.map(({ d, slots }) => <section key={d.date} aria-label={dayLong(d.date)}>
          <h3 className={`mb-1.5 flex items-center gap-2 text-sm font-bold ${d.date === todayIso() ? "text-primary-700" : "text-foreground-900"}`}>{dayLong(d.date)}{d.date === todayIso() ? " · today" : ""}
            {/* // rule-policy: technical trainer-hours-here 2026-12-10 owner (TRAINER-HOURS-HERE): display and existing actions; no configurable value. */}
            {onSetDay ? <button type="button" onClick={() => onSetDay(d.date)} className="ml-auto text-xs font-semibold text-primary-700 hover:underline" data-testid="day-set-hours">Set hours</button> : null}</h3>
          <ul className="space-y-1.5">{slots.map(row)}</ul>
        </section>)}</div>}

    {picked && picked.state === "shared" ? <Modal open title={`Shared · ${dayLong(picked.date)} ${clock(picked.start)}–${clock(picked.end)}`} width="max-w-md" onClose={() => setPicked(null)}
      footer={<div className="flex flex-wrap justify-end gap-2">
        <button type="button" onClick={() => findFree(picked)} className="rounded-lg border border-background-300 bg-white px-3 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100">Find a free slot</button>
        {onBook ? <button type="button" onClick={() => { const p = picked; setPicked(null); onBook({ date: p.date, start: clock(p.start), end: clock(p.end) }); }} className="rounded-lg bg-primary-600 px-3 py-2 text-sm font-semibold text-white hover:bg-primary-700" data-testid="slot-book-anyway">Book anyway</button> : null}
      </div>}>
      <div className="space-y-3 text-sm" data-testid="shared-detail">
        <p className="text-foreground-800">This {kind === "room" ? "room" : "trainer"} isn&rsquo;t held. Batches pencilled here keep it only if a student joins first.</p>
        <ul className="divide-y divide-background-200 rounded-lg border border-dashed border-amber-300 bg-amber-50/60">{picked.block.classes.map((c) => <li key={c.id} className="flex items-center justify-between gap-2 px-3 py-2">
          <span className="min-w-0"><b className="block truncate text-foreground-950">{c.batchName ?? "Batch"}</b><span className="text-xs text-foreground-600">{KIND_LABEL[c.kind]} · {clock(toMin(c.start))}–{clock(toMin(c.end))} · {other(c)}</span></span>
          <span className="shrink-0 rounded-full bg-white px-2 py-0.5 text-[11px] font-semibold text-amber-900 ring-1 ring-amber-300">{c.students} students</span></li>)}</ul>
        <p className="flex gap-2 rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950"><i className="ri-error-warning-line text-amber-700" aria-hidden="true" />If you book this, you get it. A pencilled batch that gets a student later moves to another free {kind === "room" ? "room" : "trainer"}.</p>
      </div>
    </Modal> : null}
    {picked && picked.state === "booked" ? <Modal open title={`Booked · ${dayLong(picked.date)} ${clock(picked.start)}–${clock(picked.end)}`} width="max-w-md" onClose={() => setPicked(null)}>
      <ul className="space-y-2 text-sm" data-testid="booked-detail">{[...picked.block.classes].sort((a, b) => Number(a.tentative) - Number(b.tentative)).map((c) => <li key={c.id} className={c.tentative ? "rounded-lg border-2 border-dashed border-amber-400 bg-amber-50 p-3" : "rounded-lg border border-violet-200 bg-violet-50 p-3"}>
        <p className={`flex items-center gap-1.5 font-semibold ${c.tentative ? "text-amber-950" : "text-violet-950"}`}><i className={c.tentative ? "ri-pencil-line" : "ri-lock-line"} aria-hidden="true" />{c.batchName ?? "Batch"} <span className="text-xs font-normal">{KIND_LABEL[c.kind]}{c.tentative ? " · pencilled, moves if needed" : ""}</span></p>
        <dl className="mt-1 grid grid-cols-[5rem_1fr] gap-y-0.5 text-xs text-foreground-800">
          <dt className="text-foreground-500">Students</dt><dd>{c.students}</dd>
          <dt className="text-foreground-500">Time</dt><dd>{clock(toMin(c.start))}–{clock(toMin(c.end))}</dd>
          <dt className="text-foreground-500">Trainer</dt><dd>{c.trainerId ? (kind === "trainer" ? av?.name : names[c.trainerId]) ?? "Trainer" : "No trainer"}</dd>
          <dt className="text-foreground-500">Room</dt><dd>{c.roomId ? (kind === "room" ? av?.name : names[c.roomId]) ?? "Room" : "No room"}</dd>
        </dl></li>)}</ul>
    </Modal> : null}
  </div>;
}
