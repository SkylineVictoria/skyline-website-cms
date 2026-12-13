// BATCH-DRAWER (owner 2026-12-09: "give admin full right to change whatever he wants and design the screen accordingly"; mockup approved):
// one drawer for a batch (address ?drawer=/admin/lms/batch/<id>) with Overview, Students, Classes, Units, Room and trainer and History.
// An Admin / RTO Manager changes anything; a check that would refuse the change (room or trainer busy, room closed, holiday, unit overlap)
// comes back as warnings with Override + a required reason: the change saves, is logged with the reason and shows under Needs attention.
// Hard stops stay in the database (AVETMISS-reported periods, attendance already marked, not an Admin). Everyone else sees it read-only.
// rule-policy: technical batch-drawer 2026-12-09 owner (BATCH-DRAWER): admin changes with warnings, Override and a reason; the database decides. No configurable value.
import { useDataChanged } from "@/lib/liveData";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { useParams, useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { rto, rtoFlow, type LocationRooms, type StaffOption } from "@/pages/admin/lib/rto";
import { Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import BatchResourcesDialog from "@/pages/admin/lms/BatchResourcesDialog";
import ChangeBatch from "@/pages/admin/lms/ChangeBatch";
import PrereqMoveDialog from "@/pages/admin/lms/PrereqMoveDialog";
import { PlacementChangeDialog } from "@/pages/admin/components/PlacementSteps";
import EnrolInBatch from "@/pages/admin/components/EnrolInBatch";
import StudentTimelineDrawer from "@/components/qualification/StudentTimeline";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";

export type BatchClass = { id: string; date: string; start: string; end: string; unitId: string | null; unit: string | null; unitBatchId: string | null; roomId: string | null; room: string | null;
  trainerId: string | null; trainer: string | null; soft: boolean; hold: boolean; manual: boolean; status: string; past: boolean; override: boolean;
  tag?: { movedFrom: string | null; swapped: "room" | "trainer" | "both" | null } | null };
type Unit = { id: string; unitId: string; code: string; name: string; start: string; end: string; status: string; started: boolean; students: number; classes: number };
type Student = { enrolmentId: string; studentId: string; name: string; role: string; status: string; waitingPrereq: boolean; regularFrom: string | null; now: { code: string; start: string; end: string } | null; unitNo: number };
type Override = { id: string; kind: string; clashes: string[]; reason: string; at: string; classes: number };
export type BatchView = {
  id: string; name: string; code: string; type: string; calendar: string | null; courseId: string | null; courseCode: string | null; start: string | null; end: string | null;
  capacity: number | null; active: boolean; status: string | null; filled: number; canManage: boolean; today: string; roomId: string | null; room: string | null;
  trainerId: string | null; trainer: string | null; week: { weekday: number; start: string; end: string }[]; classes: BatchClass[]; upcoming: number; units: Unit[]; students: Student[];
  candidates: { studentId: string; name: string }[]; attention: { noRoomOrTrainer: number; overrides: Override[] };
};
type History = { id: number; at: string; action: string; entity: string; reason: string | null; before: Record<string, unknown> | null; after: Record<string, unknown> | null; override: boolean; who: string | null };
type Saved = { saved: boolean; warnings: string[] };

const fmt = (d: string | null) => (d ? new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" }) : "—");
const short = (d: string) => new Date(`${d.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short" });
const hm = (t: string | null | undefined) => (t ?? "").slice(0, 5);
const DAYS = ["", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"];
const kindLabel = (t: string) => (t === "regular" ? "Regular" : t === "prerequisite" ? "PreReq" : t === "catch_up" ? "Catch-up" : t);
const inp = "mt-1 w-full min-w-0 rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
const btn = "inline-flex items-center gap-1 rounded-md border border-background-300 bg-white px-2.5 py-1.5 text-xs font-semibold text-foreground-800 hover:bg-background-50 disabled:opacity-50";
const primary = "inline-flex items-center gap-1 rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50";
const addDays = (d: string, n: number) => { const x = new Date(`${d}T00:00:00Z`); x.setUTCDate(x.getUTCDate() + n); return x.toISOString().slice(0, 10); };

/** The ⋯ menu: actions for a row, so rows stay narrow on a phone. */
export function MoreMenu({ items, label = "Actions", testid }: { items: { label: string; onClick: () => void; danger?: boolean; hidden?: boolean }[]; label?: string; testid?: string }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const off = (e: MouseEvent) => { if (!ref.current?.contains(e.target as Node)) setOpen(false); };
    window.addEventListener("mousedown", off);
    return () => window.removeEventListener("mousedown", off);
  }, [open]);
  const shown = items.filter((i) => !i.hidden);
  if (!shown.length) return null;
  return <div className="relative shrink-0" ref={ref}>
    <button type="button" aria-label={label} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen((o) => !o)} data-testid={testid}
      className="rounded-md border border-background-300 bg-white px-2 py-1 text-sm leading-none text-foreground-700 hover:bg-background-50"><i className="ri-more-fill" aria-hidden="true" /></button>
    {open ? <ul role="menu" className="absolute right-0 z-50 mt-1 w-56 max-w-[80vw] rounded-md border border-background-200 bg-white py-1 shadow-lg">
      {shown.map((i) => <li key={i.label}><button type="button" role="menuitem" onClick={() => { setOpen(false); i.onClick(); }}
        className={`block w-full px-3 py-2 text-left text-sm hover:bg-background-50 ${i.danger ? "text-red-700" : "text-foreground-800"}`}>{i.label}</button></li>)}
    </ul> : null}
  </div>;
}

/** Warnings from the server, with Override and the reason it needs. */
function OverrideBox({ warnings, override, setOverride }: { warnings: string[]; override: boolean; setOverride: (v: boolean) => void }) {
  if (!warnings.length) return null;
  return <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950" role="status" data-testid="bd-warnings">
    <p className="font-semibold"><i className="ri-alert-line mr-1" aria-hidden="true" />{warnings.length} clash{warnings.length === 1 ? "" : "es"}</p>
    <ul className="mt-1 list-disc space-y-0.5 pl-4">{warnings.slice(0, 12).map((w, i) => <li key={i} className="break-words">{w}</li>)}</ul>
    {warnings.length > 12 ? <p className="mt-1">…and {warnings.length - 12} more.</p> : null}
    <label className="mt-2 flex items-start gap-2 font-semibold"><input type="checkbox" className="mt-0.5" checked={override} onChange={(e) => setOverride(e.target.checked)} data-testid="bd-override" />
      Override: save anyway (logged with your reason; shown under Needs attention)</label>
  </div>;
}

/** A dialog asking only for a reason (cancel a class, remove a student, pause, deactivate). */
function ReasonDialog({ title, text, action, danger, onClose, run }: { title: string; text: ReactNode; action: string; danger?: boolean; onClose: () => void; run: (reason: string) => Promise<string | null> }) {
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  return <Modal open title={title} onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
    <button type="button" className={btn} onClick={onClose}>Back</button>
    <button type="button" disabled={!reason.trim() || busy} data-testid="bd-reason-confirm" className={danger ? "rounded-md bg-red-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-red-700 disabled:opacity-50" : primary}
      onClick={() => { setBusy(true); setError(""); void run(reason.trim()).then((e) => { setBusy(false); if (e) setError(e); }); }}>{busy ? "Saving…" : action}</button></div>}>
    <div className="space-y-2 text-sm">
      <div className="text-foreground-700">{text}</div>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      <label className="block text-xs font-semibold text-foreground-700">Reason (required, kept in the log)<input className={inp} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="bd-reason" /></label>
    </div>
  </Modal>;
}

type Pick = { id: string; name: string };
/** Change one class (date, times, room, trainer) or add an extra class: preview first, then Override with a reason when it clashes. */
function ClassDialog({ batch, cls, rooms, staff, onClose, onDone }: { batch: BatchView; cls: BatchClass | null; rooms: Pick[]; staff: Pick[]; onClose: () => void; onDone: (m: string) => void }) {
  const units = batch.units.filter((u) => u.end >= batch.today);
  const [unitBatch, setUnitBatch] = useState(cls?.unitBatchId ?? units[0]?.id ?? "");
  const [date, setDate] = useState(cls?.date ?? batch.today);
  const [start, setStart] = useState(hm(cls?.start) || "09:00");
  const [end, setEnd] = useState(hm(cls?.end) || "13:00");
  const [room, setRoom] = useState(cls?.roomId ?? batch.roomId ?? "");
  const [trainer, setTrainer] = useState(cls?.trainerId ?? batch.trainerId ?? "");
  const [reason, setReason] = useState(""); const [notify, setNotify] = useState(false);
  const [warn, setWarn] = useState<string[] | null>(null); const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { setWarn(null); setOverride(false); }, [unitBatch, date, start, end, room, trainer]);
  const call = async (preview: boolean) => {
    setBusy(true); setError("");
    const args = { p_date: date, p_start: start, p_end: end, p_room: room || null, p_trainer: trainer || null, p_reason: reason.trim() || null, p_override: override, p_preview: preview };
    const { data, error: e } = cls ? await supabase.rpc("batch_class_edit", { p_session: cls.id, ...args, p_notify: notify })
      : await supabase.rpc("batch_class_add", { p_batch: batch.id, p_unit_batch: unitBatch, ...args });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as Saved;
    setWarn(r.warnings ?? []);
    if (r.saved) onDone(cls ? `Class on ${fmt(date)} changed${r.warnings.length ? " (override logged)" : ""}.` : `Extra class added on ${fmt(date)}${r.warnings.length ? " (override logged)" : ""}.`);
  };
  const checked = warn !== null;
  const canSave = checked && !!reason.trim() && (!warn.length || override);
  return <Modal open title={cls ? `Change class · ${fmt(cls.date)}` : "Extra class"} width="max-w-xl" onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
    <button type="button" className={btn} onClick={onClose}>Cancel</button>
    {!checked ? <button type="button" className={primary} disabled={busy || !date || !start || !end || (!cls && !unitBatch)} onClick={() => void call(true)} data-testid="bd-class-check">{busy ? "Checking…" : "Check"}</button>
      : <button type="button" className={primary} disabled={busy || !canSave} onClick={() => void call(false)} data-testid="bd-class-save">{busy ? "Saving…" : "Save"}</button>}</div>}>
    <div className="space-y-3 text-sm" data-testid="bd-class-dialog">
      {!cls ? <label className="block text-xs font-semibold text-foreground-700">Unit<select className={inp} value={unitBatch} onChange={(e) => setUnitBatch(e.target.value)}>
        {units.map((u) => <option key={u.id} value={u.id}>{u.code} · {short(u.start)} – {short(u.end)}</option>)}</select></label> : null}
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
        <label className="text-xs font-semibold text-foreground-700">Date<input type="date" className={inp} value={date} onChange={(e) => setDate(e.target.value)} /></label>
        <label className="text-xs font-semibold text-foreground-700">Start<input type="time" className={inp} value={start} onChange={(e) => setStart(e.target.value)} /></label>
        <label className="text-xs font-semibold text-foreground-700">End<input type="time" className={inp} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
      </div>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-xs font-semibold text-foreground-700">Room<select className={inp} value={room} onChange={(e) => setRoom(e.target.value)}><option value="">No room</option>
          {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-foreground-700">Trainer<select className={inp} value={trainer} onChange={(e) => setTrainer(e.target.value)}><option value="">No trainer</option>
          {staff.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      </div>
      {checked && !warn.length ? <p className="rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-900" role="status">No clash: the room, trainer and date are free.</p> : null}
      <OverrideBox warnings={warn ?? []} override={override} setOverride={setOverride} />
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      {cls ? <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Tell the students (kept with the change)</label> : null}
      <label className="block text-xs font-semibold text-foreground-700">Reason (required, kept in the log)<input className={inp} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="bd-class-reason" /></label>
    </div>
  </Modal>;
}

/** Move a unit block: preview the moved and later blocks, then save (students' unit dates and assessments follow). */
function UnitMoveDialog({ unit, onClose, onDone }: { unit: Unit; onClose: () => void; onDone: (m: string) => void }) {
  const [start, setStart] = useState(addDays(unit.start, 7));
  const [preview, setPreview] = useState<{ delta: number; blocks: { id: string; code: string; from: string; to: string; newFrom: string; newTo: string; students: number }[]; warnings: string[] } | null>(null);
  const [override, setOverride] = useState(false); const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { setPreview(null); setOverride(false); }, [start]);
  const call = async (p: boolean) => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("batch_unit_move", { p_unit_batch: unit.id, p_start: start, p_reason: reason.trim() || null, p_override: override, p_preview: p });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { saved: boolean; delta: number; blocks: NonNullable<typeof preview>["blocks"]; warnings: string[] };
    if (r.saved) { onDone(`${unit.code} moved ${r.delta > 0 ? "later" : "earlier"} by ${Math.abs(r.delta)} days; ${r.blocks.length - 1} later block${r.blocks.length === 2 ? "" : "s"} shifted.`); return; }
    setPreview({ delta: r.delta, blocks: r.blocks ?? [], warnings: r.warnings ?? [] });
  };
  const canSave = !!preview && preview.delta !== 0 && !!reason.trim() && (!preview.warnings.length || override);
  return <Modal open title={`Move ${unit.code}`} width="max-w-xl" onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
    <button type="button" className={btn} onClick={onClose}>Cancel</button>
    {!preview ? <button type="button" className={primary} disabled={busy || !start} onClick={() => void call(true)} data-testid="bd-unit-preview">{busy ? "Checking…" : "Preview"}</button>
      : <button type="button" className={primary} disabled={busy || !canSave} onClick={() => void call(false)} data-testid="bd-unit-save">{busy ? "Moving…" : "Move"}</button>}</div>}>
    <div className="space-y-3 text-sm" data-testid="bd-unit-dialog">
      <p className="text-foreground-700">Now {fmt(unit.start)} – {fmt(unit.end)}. The blocks after it shift by the same days; the students&rsquo; unit dates, assessments and reporting dates follow.</p>
      <label className="block text-xs font-semibold text-foreground-700">New start<input type="date" className={inp} value={start} min={new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" })} onChange={(e) => setStart(e.target.value)} /></label>
      {preview ? <ul className="divide-y divide-background-100 rounded-md border border-background-200 text-xs" data-testid="bd-unit-blocks">
        {preview.blocks.map((b) => <li key={b.id} className="flex flex-wrap gap-x-3 gap-y-0.5 px-2.5 py-1.5"><b>{b.code}</b>
          <span className="text-foreground-500 line-through">{short(b.from)} – {short(b.to)}</span><span>{short(b.newFrom)} – {short(b.newTo)}</span>
          <span className="text-foreground-600">{b.students} student{b.students === 1 ? "" : "s"}</span></li>)}</ul> : null}
      {preview && !preview.warnings.length ? <p className="rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-900" role="status">No clash found.</p> : null}
      <OverrideBox warnings={preview?.warnings ?? []} override={override} setOverride={setOverride} />
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      <label className="block text-xs font-semibold text-foreground-700">Reason (required, kept in the log)<input className={inp} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="bd-unit-reason" /></label>
    </div>
  </Modal>;
}

function EditDialog({ batch, onClose, onDone }: { batch: BatchView; onClose: () => void; onDone: (m: string) => void }) {
  const [name, setName] = useState(batch.name); const [seats, setSeats] = useState(batch.capacity ? String(batch.capacity) : "");
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const save = async () => {
    setBusy(true); setError("");
    if (name.trim() !== batch.name) { const { error: e } = await supabase.rpc("batch_rename", { p_batch: batch.id, p_name: name.trim() }); if (e) { setBusy(false); setError(e.message); return; } }
    if ((seats || null) !== (batch.capacity ? String(batch.capacity) : null)) {
      const { error: e } = await supabase.rpc("batch_set_seats", { p_batch: batch.id, p_seats: seats ? Number(seats) : null }); if (e) { setBusy(false); setError(e.message); return; }
    }
    setBusy(false); onDone("Saved.");
  };
  return <Modal open title="Edit name and seats" onClose={onClose} footer={<div className="flex justify-end gap-2"><button type="button" className={btn} onClick={onClose}>Cancel</button>
    <button type="button" className={primary} disabled={busy || !name.trim()} onClick={() => void save()}>{busy ? "Saving…" : "Save"}</button></div>}>
    <div className="space-y-2 text-sm">
      <label className="block text-xs font-semibold text-foreground-700">Name<input className={inp} value={name} maxLength={120} onChange={(e) => setName(e.target.value)} /></label>
      <label className="block text-xs font-semibold text-foreground-700">Seats (blank: the room&rsquo;s capacity)<input type="number" min={1} max={1000} className={inp} value={seats} onChange={(e) => setSeats(e.target.value)} /></label>
      <p className="text-xs text-foreground-500">More students than seats is allowed for an Admin: the database warns and logs it.</p>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
    </div>
  </Modal>;
}

// BATCH-RESCHEDULE (owner, 2026-12-13: "need easy way to reschedule"; mockup approved: Calendar and List, one Reschedule drawer).
// rule-policy: technical batch-reschedule 2026-12-13 owner (BATCH-RESCHEDULE): Calendar / List of the batch's classes, tap or drag a class, one Reschedule drawer (this class only / from this class on / shift the whole batch); the database checks and refuses. No configurable value.
const isoDow = (d: string) => { const x = new Date(`${d}T00:00:00Z`).getUTCDay(); return x === 0 ? 7 : x; };
const dayShort = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });
const clk = (t: string | null | undefined, ampm = true) => { if (!t) return ""; const [h, m] = t.split(":").map(Number); return `${h % 12 || 12}${m ? `:${String(m).padStart(2, "0")}` : ""}${ampm ? (h < 12 ? "am" : "pm") : ""}`; };
const initials = (n: string | null) => (n ?? "").split(/\s+/).filter(Boolean).slice(0, 2).map((w) => w[0]).join("").toUpperCase();
type Scope = "once" | "from" | "shift";

/** The small tags on a class: where it was moved from, a swapped room / trainer. */
export function ClassTags({ c }: { c: BatchClass }) {
  const sw = c.tag?.swapped;
  return <>
    {c.tag?.movedFrom ? <span className="ml-1.5 inline-block whitespace-nowrap rounded-full bg-violet-100 px-1.5 text-[11px] font-semibold text-violet-800" data-testid="bd-tag-moved">Moved from {dayShort(c.tag.movedFrom)}</span> : null}
    {sw ? <span className="ml-1.5 inline-block whitespace-nowrap rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900" data-testid="bd-tag-swapped">{sw === "room" ? "Room swapped" : sw === "trainer" ? "Trainer swapped" : "Room and trainer swapped"}</span> : null}
  </>;
}

/** Month calendar of the batch's coming classes: tap a class for its actions, drag it to another day to move it. */
function ClassMonth({ classes, type, today, can, picked, onPick, onDropDay }: { classes: BatchClass[]; type: string; today: string; can: boolean; picked: string | null;
  onPick: (c: BatchClass) => void; onDropDay: (c: BatchClass, date: string) => void }) {
  const months = useMemo(() => [...new Set(classes.map((c) => c.date.slice(0, 7)))].sort(), [classes]);
  const [mi, setMi] = useState(0);
  const [over, setOver] = useState<string | null>(null);
  const i = Math.min(mi, Math.max(0, months.length - 1));
  const ym = months[i] ?? today.slice(0, 7);
  const first = `${ym}-01`; const gridStart = addDays(first, 1 - isoDow(first));
  const lastDay = addDays(addDays(first, 32).slice(0, 7) + "-01", -1); const gridEnd = addDays(lastDay, 7 - isoDow(lastDay));
  const days: string[] = []; for (let d = gridStart; d <= gridEnd; d = addDays(d, 1)) days.push(d);
  const byDay = new Map<string, BatchClass[]>(); for (const c of classes) byDay.set(c.date, [...(byDay.get(c.date) ?? []), c]);
  const label = new Date(`${first}T00:00:00`).toLocaleDateString("en-AU", { month: "long", year: "numeric" });
  const inMonthCount = classes.filter((c) => c.date.startsWith(ym)).length;
  const dot = (cl: string, t: string) => <span className="inline-flex items-center gap-1"><span className={`h-2 w-2 rounded-full ${cl}`} aria-hidden="true" />{t}</span>;
  return <div className="rounded-xl border border-background-200 bg-white p-2.5 shadow-sm sm:p-3" data-testid="bd-class-month">
    <div className="flex items-center gap-2">
      <div className="min-w-0 flex-1"><p className="text-base font-semibold text-foreground-950">{label}</p>
        <p className="text-[11px] text-foreground-500">{inMonthCount} class{inMonthCount === 1 ? "" : "es"} this month</p></div>
      <button type="button" className="h-8 w-8 rounded-full border border-background-200 text-foreground-700 hover:bg-background-50 disabled:opacity-30" disabled={i === 0} onClick={() => setMi(i - 1)} aria-label="Previous month"><i className="ri-arrow-left-s-line" aria-hidden="true" /></button>
      <button type="button" className="h-8 w-8 rounded-full border border-background-200 text-foreground-700 hover:bg-background-50 disabled:opacity-30" disabled={i >= months.length - 1} onClick={() => setMi(i + 1)} aria-label="Next month"><i className="ri-arrow-right-s-line" aria-hidden="true" /></button>
    </div>
    <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[11px] text-foreground-600">
      {dot(type === "prerequisite" ? "bg-primary-500" : "bg-green-500", type === "prerequisite" ? "PreReq class" : "Class")}{dot("bg-violet-500", "Moved")}{dot("bg-amber-500", "Needs room / trainer")}{dot("bg-foreground-300", "Held")}
    </div>
    <div className="mt-2 grid grid-cols-7 gap-1">
      {["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"].map((d, k) => <p key={d} className={`pb-0.5 text-center text-[10px] font-semibold uppercase tracking-wide ${k > 4 ? "text-foreground-400" : "text-foreground-500"}`}>{d.slice(0, 1)}<span className="hidden sm:inline">{d.slice(1)}</span></p>)}
      {days.map((d) => { const cs = byDay.get(d) ?? []; const inMonth = d.startsWith(ym); const canDrop = can && d >= today; const wknd = isoDow(d) > 5;
        return <div key={d} className={`flex min-h-[4.25rem] min-w-0 flex-col rounded-lg border p-1 transition-colors ${over === d ? "border-violet-400 bg-violet-50" : cs.length ? "border-background-200 bg-white" : wknd ? "border-transparent bg-background-50" : "border-background-100 bg-background-50/60"} ${inMonth ? "" : "opacity-40"}`}
          onDragOver={canDrop ? (e) => { e.preventDefault(); setOver(d); } : undefined} onDragLeave={() => setOver((o) => (o === d ? null : o))}
          onDrop={canDrop ? (e) => { e.preventDefault(); setOver(null); const c = classes.find((x) => x.id === e.dataTransfer.getData("text/plain")); if (c && c.date !== d) onDropDay(c, d); } : undefined}>
          <span className={`mb-0.5 inline-flex h-5 w-5 items-center justify-center self-start rounded-full text-[10px] font-semibold ${d === today ? "bg-primary-600 text-white" : "text-foreground-700"}`}>{Number(d.slice(8))}</span>
          {cs.map((c) => { const needs = !c.soft && (!c.roomId || !c.trainerId);
            const look = c.hold ? "border-foreground-300 bg-background-100 text-foreground-500" : c.tag?.movedFrom ? "border-violet-500 bg-violet-50 text-violet-800" : needs ? "border-amber-500 bg-amber-50 text-amber-900"
              : type === "prerequisite" ? "border-primary-500 bg-primary-50 text-primary-800" : "border-green-500 bg-green-50 text-green-900";
            return <button key={c.id} type="button" draggable={can} onDragStart={(e) => e.dataTransfer.setData("text/plain", c.id)} onClick={() => onPick(c)} data-testid="bd-month-class"
              title={`${fmt(c.date)} ${hm(c.start)}–${hm(c.end)} · ${c.unit ?? ""} · ${c.trainer ?? "No trainer"} · ${c.room ?? "No room"}`}
              className={`mt-0.5 block w-full min-w-0 rounded border-l-[3px] px-1 py-0.5 text-left leading-tight shadow-sm ${look} ${picked === c.id ? "ring-2 ring-primary-600 ring-offset-1" : ""}`}>
              <span className="block truncate text-[10px] font-semibold">{clk(c.start, false)}–{clk(c.end, false)}</span>
              <span className="block truncate text-[9px] opacity-80">{initials(c.trainer) || "—"}</span></button>; })}
        </div>; })}
    </div>
    <p className="mt-2 text-[11px] text-foreground-500">{can ? "Tap a class for its actions, or drag it to another day." : "Tap a class to see it."}</p>
  </div>;
}

/** One Reschedule drawer: this class only, from this class on, or shift the whole batch. */
function RescheduleDrawer({ batch, cls, scope: scope0, date0, rooms, staff, onClose, onDone, onFromHere }: { batch: BatchView; cls: BatchClass; scope: Scope; date0?: string;
  rooms: Pick[]; staff: Pick[]; onClose: () => void; onDone: (m: string) => void; onFromHere: (sessionId: string) => void }) {
  const [scope, setScope] = useState<Scope>(scope0);
  const [date, setDate] = useState(date0 ?? cls.date);
  const [start, setStart] = useState(hm(cls.start)); const [end, setEnd] = useState(hm(cls.end));
  const [room, setRoom] = useState(cls.roomId ?? ""); const [trainer, setTrainer] = useState(cls.trainerId ?? "");
  const [reason, setReason] = useState(""); const [notify, setNotify] = useState(true);
  const [warn, setWarn] = useState<string[] | null>(null); const [override, setOverride] = useState(false);
  const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  // from this class on: which weekly class moves (the first coming class on that weekday)
  const upcoming = batch.classes.filter((c) => !c.past && !c.soft);
  const weekdays = [...new Set(upcoming.map((c) => isoDow(c.date)))].sort();
  const [fromDay, setFromDay] = useState(isoDow(cls.date));
  const fromCls = upcoming.find((c) => isoDow(c.date) === fromDay && c.date >= cls.date) ?? upcoming.find((c) => isoDow(c.date) === fromDay);
  // shift: the unit of this class when it has not started, else the next one that has not (a started unit can't move)
  const units = [...batch.units].sort((a, z) => a.start.localeCompare(z.start));
  const shiftUnit = units.find((u) => !u.started && u.end >= cls.date);
  const [n, setN] = useState(1); const [per, setPer] = useState<"weeks" | "days">("weeks");
  const [blocks, setBlocks] = useState<{ code: string; from: string; to: string; newFrom: string; newTo: string; students: number }[]>([]);
  const days = per === "weeks" ? n * 7 : n;
  const once = { date, start, end, room, trainer };
  useEffect(() => { setWarn(null); setOverride(false); setError(""); }, [scope, date, start, end, room, trainer, n, per]);
  // the check runs by itself as the fields change (a green line, or the clashes with Override)
  useEffect(() => {
    if (scope === "from") return;
    if (scope === "once" && (!date || !start || !end || end <= start)) return;
    if (scope === "shift" && (!shiftUnit || !n)) return;
    let live = true;
    const t = window.setTimeout(async () => {
      const { data, error: e } = scope === "once"
        ? await supabase.rpc("batch_class_edit", { p_session: cls.id, p_date: date, p_start: start, p_end: end, p_room: room || null, p_trainer: trainer || null, p_reason: null, p_override: false, p_preview: true, p_notify: false })
        : await supabase.rpc("batch_unit_move", { p_unit_batch: shiftUnit!.id, p_start: addDays(shiftUnit!.start, days), p_reason: null, p_override: false, p_preview: true });
      if (!live) return;
      if (e) { setError(e.message); setWarn(null); return; }
      const r = data as Saved & { blocks?: typeof blocks };
      setWarn(r.warnings ?? []); setBlocks(r.blocks ?? []);
    }, 350);
    return () => { live = false; window.clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [scope, JSON.stringify(once), n, per, cls.id, shiftUnit?.id]);
  const save = async () => {
    setBusy(true); setError("");
    const { data, error: e } = scope === "once"
      ? await supabase.rpc("batch_class_edit", { p_session: cls.id, p_date: date, p_start: start, p_end: end, p_room: room || null, p_trainer: trainer || null, p_reason: reason.trim(), p_override: override, p_preview: false, p_notify: notify })
      : await supabase.rpc("batch_unit_move", { p_unit_batch: shiftUnit!.id, p_start: addDays(shiftUnit!.start, days), p_reason: reason.trim(), p_override: override, p_preview: false });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as Saved;
    if (!r.saved) { setWarn(r.warnings ?? []); return; }
    const logged = r.warnings?.length ? " (override logged)" : "";
    onDone(scope === "once" ? `Class moved to ${fmt(date)} ${start}–${end}${logged}.` : `Batch shifted ${n} ${per === "weeks" ? (n === 1 ? "week" : "weeks") : (n === 1 ? "day" : "days")} later from ${blocks[0]?.code ?? "the unit"}${logged}.`);
  };
  const roomName = rooms.find((r) => r.id === room)?.name ?? (room === cls.roomId ? cls.room : null); const trainerName = staff.find((s) => s.id === trainer)?.name ?? (trainer === cls.trainerId ? cls.trainer : null);
  const freeText = trainer && room ? `${trainerName ?? "The trainer"} and ${roomName ?? "the room"} are free` : trainer ? `${trainerName ?? "The trainer"} is free (no room set)`
    : room ? `${roomName ?? "The room"} is free (no trainer set)` : "No clash (no room or trainer set)";
  const canSave = scope !== "from" && warn !== null && !!reason.trim() && (!warn.length || override) && !busy;
  const card = (id: Scope, title: string, sub: string, disabled?: string) => <button type="button" role="radio" aria-checked={scope === id} disabled={!!disabled} onClick={() => setScope(id)} data-testid={`bd-scope-${id}`}
    className={`flex w-full items-start gap-2 rounded-lg border px-3 py-2 text-left text-sm disabled:opacity-50 ${scope === id ? "border-primary-500 bg-primary-50" : "border-background-300 bg-white"}`}>
    <span className={`mt-0.5 h-4 w-4 shrink-0 rounded-full border-2 ${scope === id ? "border-[5px] border-primary-600" : "border-foreground-300"}`} aria-hidden="true" />
    <span className="min-w-0"><b className="block text-foreground-900">{title}</b><span className="block text-xs text-foreground-600">{disabled ?? sub}</span></span></button>;
  return <Modal open title="Reschedule" width="max-w-xl" onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
    <button type="button" className={btn} onClick={onClose}>Cancel</button>
    {scope === "from" ? <button type="button" className={primary} disabled={!fromCls} onClick={() => fromCls && onFromHere(fromCls.id)} data-testid="bd-resched-continue">Continue</button>
      : <button type="button" className={primary} disabled={!canSave} onClick={() => void save()} data-testid="bd-resched-save">{busy ? "Saving…" : "Save"}</button>}</div>}>
    <div className="space-y-3 text-sm" data-testid="bd-resched">
      <p className="text-xs text-foreground-600">{fmt(cls.date)} · {clk(cls.start)}–{clk(cls.end)}{cls.unit ? ` · ${cls.unit}` : ""}</p>
      <div className="space-y-1.5" role="radiogroup" aria-label="What changes">
        <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">What changes</p>
        {card("once", "This class only", "Move it, or give it another trainer / room")}
        {card("from", "From this class on", `New weekly days, time, trainer or room from ${dayShort(cls.date)}`)}
        {card("shift", "Shift the whole batch", "Every class and unit later by days or weeks", shiftUnit ? undefined : "Every unit has started: a started unit can't move. Move single classes instead.")}
      </div>
      {scope === "once" ? <>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-3">
          <label className="text-xs font-semibold text-foreground-700">Date<input type="date" className={inp} value={date} min={batch.today} onChange={(e) => setDate(e.target.value)} data-testid="bd-resched-date" /></label>
          <label className="text-xs font-semibold text-foreground-700">Start<input type="time" className={inp} value={start} onChange={(e) => setStart(e.target.value)} /></label>
          <label className="text-xs font-semibold text-foreground-700">End<input type="time" className={inp} value={end} onChange={(e) => setEnd(e.target.value)} /></label>
        </div>
        <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
          <label className="text-xs font-semibold text-foreground-700">Trainer<select className={inp} value={trainer} onChange={(e) => setTrainer(e.target.value)}><option value="">No trainer</option>
            {cls.trainerId && !staff.some((x) => x.id === cls.trainerId) ? <option value={cls.trainerId}>{cls.trainer ?? "Current trainer"}</option> : null}
            {staff.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
          <label className="text-xs font-semibold text-foreground-700">Room<select className={inp} value={room} onChange={(e) => setRoom(e.target.value)}><option value="">No room</option>
            {cls.roomId && !rooms.some((x) => x.id === cls.roomId) ? <option value={cls.roomId}>{cls.room ?? "Current room"}</option> : null}
            {rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        </div>
        {warn === null && !error ? <p className="text-xs text-foreground-500">Checking…</p> : null}
        {warn && !warn.length ? <p className="rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-900" role="status" data-testid="bd-resched-free">{freeText} on {fmt(date)}, {clk(start)}–{clk(end)}.</p> : null}
        <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={notify} onChange={(e) => setNotify(e.target.checked)} />Tell the students (kept with the change)</label>
      </> : null}
      {scope === "from" ? <div className="space-y-2">
        <p className="text-xs font-semibold text-foreground-700">Which weekly class moves?</p>
        <div className="flex flex-wrap gap-1.5">{weekdays.map((d) => <button key={d} type="button" aria-pressed={fromDay === d} onClick={() => setFromDay(d)}
          className={`rounded-md border px-3 py-1.5 text-xs font-semibold ${fromDay === d ? "border-green-600 bg-green-600 text-white" : "border-background-300 bg-white text-foreground-700"}`}>{DAYS[d]}</button>)}</div>
        <p className="text-xs text-foreground-600">{fromCls ? <>From {fmt(fromCls.date)} every {DAYS[fromDay]} class moves to the weekday, time, trainer and room you pick next. The week keeps its hours; the database checks rooms, trainers, holidays and unit dates.</> : "No coming class on that day."}</p>
      </div> : null}
      {scope === "shift" && shiftUnit ? <div className="space-y-2">
        <div className="flex items-end gap-2">
          <label className="text-xs font-semibold text-foreground-700">Later by<input type="number" min={1} max={52} className={`${inp} w-20`} value={n} onChange={(e) => setN(Math.max(1, Math.min(52, Number(e.target.value) || 1)))} data-testid="bd-shift-n" /></label>
          <select className={`${inp} w-28`} value={per} onChange={(e) => setPer(e.target.value as "weeks" | "days")} aria-label="Days or weeks"><option value="weeks">weeks</option><option value="days">days</option></select>
        </div>
        <p className="text-xs text-foreground-600">From {shiftUnit.code} ({fmt(shiftUnit.start)}) every unit and its classes move {days} days later; units that have started stay.</p>
        {blocks.length ? <ul className="divide-y divide-background-100 rounded-md border border-background-200 bg-white text-xs">{blocks.map((x) => <li key={x.code + x.from} className="px-2.5 py-1.5">
          <b>{x.code}</b> {short(x.from)}–{short(x.to)} → <b>{short(x.newFrom)}–{short(x.newTo)}</b>{x.students ? ` · ${x.students} student${x.students === 1 ? "" : "s"}` : ""}</li>)}</ul> : null}
        {warn && !warn.length ? <p className="rounded-md bg-green-50 px-2.5 py-1.5 text-xs text-green-900" role="status">No clash: rooms, trainers and dates are free.</p> : null}
      </div> : null}
      {scope !== "from" ? <OverrideBox warnings={warn ?? []} override={override} setOverride={setOverride} /> : null}
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      {scope !== "from" ? <label className="block text-xs font-semibold text-foreground-700">Reason (required, kept in the log)<input className={inp} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="bd-resched-reason" /></label> : null}
    </div>
  </Modal>;
}

const Tile = ({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) => <div className="min-w-0 rounded-lg border border-background-200 bg-white p-3">
  <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{label}</p><p className="mt-0.5 break-words text-lg font-semibold text-foreground-950">{value}</p>
  {sub ? <p className="text-xs text-foreground-600">{sub}</p> : null}</div>;

type Tab = "overview" | "students" | "classes" | "units" | "resources" | "history";
type Dialog = { kind: "edit" } | { kind: "pause" } | { kind: "active" } | { kind: "class"; cls: BatchClass | null } | { kind: "resources"; session?: string | null }
  | { kind: "unit"; unit: Unit } | { kind: "add"; studentId: string } | { kind: "move"; st: Student } | { kind: "prereq"; st: Student }
  | { kind: "start"; st: Student } | { kind: "timeline"; st: Student } | { kind: "remove"; st: Student }
  | { kind: "resched"; cls: BatchClass; scope: Scope; date?: string } | { kind: "fromHere"; sessionId: string } | null;

export function BatchDrawerBody({ batchId, initialTab = "overview", focusClass }: { batchId: string; initialTab?: Tab; focusClass?: string | null }) {
  const [b, setB] = useState<BatchView | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>(initialTab);
  const [view, setView] = useState<"calendar" | "list">("calendar");
  const [picked, setPicked] = useState<string | null>(null);
  const [history, setHistory] = useState<History[] | null>(null);
  const [rooms, setRooms] = useState<Pick[]>([]); const [staff, setStaff] = useState<Pick[]>([]);
  const [dialog, setDialog] = useState<Dialog>(null);
  const [addPick, setAddPick] = useState("");
  const load = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("batch_drawer", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    setB(data as BatchView); setError("");
  }, [batchId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  useEffect(() => {
    rtoFlow<LocationRooms[]>("locations_rooms").then((l) => setRooms(l.flatMap((x) => x.rooms.filter((r) => r.isActive).map((r) => ({ id: r.id, name: `${r.name} · ${x.name}` }))))).catch(() => undefined);
    rto<StaffOption[]>("staff_list").then((s) => setStaff(s.map((x) => ({ id: x.id, name: x.name })))).catch(() => undefined);
  }, []);
  useEffect(() => {
    if (tab !== "history") return;
    setHistory(null);
    void supabase.rpc("batch_history", { p_batch: batchId }).then(({ data }) => setHistory((data as History[] | null) ?? []));
  }, [tab, batchId, b]);
  useEffect(() => {
    if (!focusClass || !b) return;
    const c = b.classes.find((x) => x.id === focusClass);
    if (c && b.canManage) { setTab("classes"); setDialog({ kind: "resched", cls: c, scope: "once" }); }
  }, [focusClass, b]);
  const done = (m: string) => { setDialog(null); setNotice(m); void load(); };
  const upcoming = useMemo(() => (b?.classes ?? []).filter((c) => !c.past), [b]);
  const pickedClass = upcoming.find((c) => c.id === picked) ?? null;
  const firstClass = upcoming.find((c) => !c.soft) ?? upcoming[0] ?? null;

  if (error && !b) return <p role="alert" className="m-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p>;
  if (!b) return <LoadingState variant="table" rows={4} columns={3} label="Loading the batch" />;
  const can = b.canManage;
  const attentionCount = b.attention.noRoomOrTrainer + b.attention.overrides.length;
  const weekText = b.week.map((w) => `${DAYS[w.weekday]} ${hm(w.start)}–${hm(w.end)}`).join(", ");
  const statusPill = !b.active ? ["On hold", "bg-amber-100 text-amber-900"] : b.filled ? ["Running", "bg-green-100 text-green-900"] : ["No students", "bg-background-100 text-foreground-700"];
  const tabs: [Tab, string][] = [["overview", "Overview"], ["students", `Students (${b.students.length})`], ["classes", "Classes"], ["units", `Units (${b.units.length})`], ["resources", "Room and trainer"], ["history", "History"]];
  const classRow = (c: BatchClass) => {
    const missing = !c.soft && (!c.roomId || !c.trainerId);
    return <li key={c.id} className={`flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-sm ${missing ? "bg-amber-50" : c.override ? "bg-orange-50" : ""}`} data-testid="bd-class-row">
      <span className="min-w-0 flex-1">
        <span className="font-semibold text-foreground-900">{fmt(c.date)} {hm(c.start)}–{hm(c.end)}</span>{c.unit ? <span className="ml-1.5 text-foreground-600">{c.unit}</span> : null}
        <span className="block break-words text-xs text-foreground-600">{<>{c.room ?? <b className="text-amber-900">No room free</b>} · {c.trainer ?? <b className="text-amber-900">No trainer free</b>}</>}
          {c.hold ? <span className="ml-1.5 rounded-full bg-primary-50 px-1.5 text-[11px] text-primary-800">Held</span> : null}
          {c.override ? <span className="ml-1.5 rounded-full bg-orange-100 px-1.5 text-[11px] font-semibold text-orange-900">Override</span> : null}<ClassTags c={c} /></span>
      </span>
      {can && !c.past ? <button type="button" className="shrink-0 rounded-md border border-primary-500 bg-white px-2.5 py-1 text-xs font-semibold text-primary-700 hover:bg-primary-50"
        onClick={() => setDialog({ kind: "resched", cls: c, scope: "once" })} data-testid="bd-class-reschedule">Reschedule</button> : null}
    </li>;
  };
  return <div className="min-w-0 space-y-3 p-3 sm:p-4" data-testid="batch-drawer">
    <header className="space-y-1">
      <div className="flex flex-wrap items-center gap-2">
        <h2 className="min-w-0 break-words text-lg font-semibold text-foreground-950">{b.name}</h2>
        <span className={`rounded-full px-2 py-0.5 text-xs font-semibold ${statusPill[1]}`}>{statusPill[0]}</span>
        {can ? <span className="ml-auto"><MoreMenu label="Batch actions" testid="bd-batch-menu" items={[
          { label: "Edit name and seats", onClick: () => setDialog({ kind: "edit" }) },
          { label: "Pause enrolments for the course side", onClick: () => setDialog({ kind: "pause" }), hidden: !b.courseId || !b.calendar },
          { label: b.active ? "Deactivate batch" : "Activate batch", danger: b.active, onClick: () => setDialog({ kind: "active" }) },
        ]} /></span> : <span className="ml-auto rounded-full bg-background-100 px-2 py-0.5 text-[11px] text-foreground-600">Read-only</span>}
      </div>
      <p className="break-words text-xs text-foreground-600">{kindLabel(b.type)} · {b.courseCode ?? "—"}{b.calendar ? ` · ${b.calendar.toUpperCase()}` : ""} · {b.code} · {fmt(b.start)} – {fmt(b.end)}
        · {b.students.length} student{b.students.length === 1 ? "" : "s"}{weekText ? ` · ${weekText}` : ""}</p>
    </header>
    <nav className="-mx-3 overflow-x-auto px-3 sm:mx-0 sm:px-0" aria-label="Batch sections"><div className="flex w-max gap-1 border-b border-background-200" role="tablist">
      {tabs.map(([id, label]) => <button key={id} type="button" role="tab" aria-selected={tab === id} onClick={() => setTab(id)} data-testid={`bd-tab-${id}`}
        className={`whitespace-nowrap border-b-2 px-3 py-2 text-sm font-semibold ${tab === id ? "border-primary-600 text-primary-800" : "border-transparent text-foreground-600 hover:text-foreground-900"}`}>{label}</button>)}
    </div></nav>
    {notice ? <p role="status" className="rounded-md bg-green-50 px-3 py-2 text-sm text-green-900">{notice}</p> : null}
    {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}

    {tab === "overview" ? <section className="space-y-3">
      <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
        <Tile label="Seats" value={`${b.filled} / ${b.capacity ?? "—"}`} sub={b.capacity && b.filled > b.capacity ? "Over the seats (allowed by an Admin)" : "filled / allowed"} />
        <Tile label="Upcoming classes" value={b.upcoming} />
        <Tile label="Room" value={b.room ?? "None"} sub={b.trainer ?? "No trainer"} />
        <Tile label="Needs attention" value={attentionCount} sub={attentionCount && can ? <button type="button" className="font-semibold text-primary-700 hover:underline" onClick={() => setTab("resources")}>Fix</button> : null} />
      </div>
      {can ? <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} onClick={() => setDialog({ kind: "resources" })} data-testid="bd-change-resources">Change room / trainer</button>
        <button type="button" className={btn} onClick={() => setDialog({ kind: "edit" })}>Edit name and seats</button>
        {b.courseId && b.calendar ? <button type="button" className={btn} onClick={() => setDialog({ kind: "pause" })}>Pause enrolments</button> : null}
        <button type="button" className={btn} onClick={() => setDialog({ kind: "active" })}>{b.active ? "Deactivate" : "Activate"}</button>
      </div> : null}
    </section> : null}

    {tab === "students" ? <section className="space-y-2">
      {can ? <div className="flex flex-wrap items-end gap-2 rounded-lg border border-background-200 bg-background-50 p-2">
        <label className="min-w-0 flex-1 text-xs font-semibold text-foreground-700">Add student (enrolled in {b.courseCode ?? "the course"})
          <select className={inp} value={addPick} onChange={(e) => setAddPick(e.target.value)} data-testid="bd-add-pick"><option value="">Choose a student</option>
            {b.candidates.map((c) => <option key={c.studentId} value={c.studentId}>{c.name}</option>)}</select></label>
        <button type="button" className={primary} disabled={!addPick} onClick={() => setDialog({ kind: "add", studentId: addPick })} data-testid="bd-add-student">Add student</button>
      </div> : null}
      {!b.students.length ? <p className="text-sm text-foreground-500">No students yet.</p> : <ul className="divide-y divide-background-100 rounded-lg border border-background-200 bg-white">
        {b.students.map((s) => <li key={s.enrolmentId} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-sm" data-testid="bd-student-row">
          <span className="min-w-0 flex-1"><span className="font-semibold text-foreground-900 break-words">{s.name}</span>
            <span className="block text-xs text-foreground-600">{s.waitingPrereq ? <span className="rounded-full bg-amber-100 px-2 py-0.5 font-semibold text-amber-900">Waiting for PreReq result</span>
              : s.now ? `Unit ${s.unitNo} (${s.now.code}) from ${short(s.now.start)}` : s.regularFrom ? `Starts ${fmt(s.regularFrom)}` : "No unit ahead"}
              {s.waitingPrereq && s.regularFrom ? ` · Regular from ${short(s.regularFrom)}` : ""}</span></span>
          {can ? <MoreMenu testid="bd-student-menu" items={[
            { label: "Move to another batch", onClick: () => setDialog({ kind: "move", st: s }) },
            { label: "Change PreReq dates", onClick: () => setDialog({ kind: "prereq", st: s }) },
            { label: "Change start unit", onClick: () => setDialog({ kind: "start", st: s }) },
            { label: "Open timeline", onClick: () => setDialog({ kind: "timeline", st: s }) },
            { label: "Remove from batch", danger: true, onClick: () => setDialog({ kind: "remove", st: s }) },
          ]} /> : <button type="button" className={btn} onClick={() => setDialog({ kind: "timeline", st: s })}>Timeline</button>}
        </li>)}</ul>}
    </section> : null}

    {tab === "classes" ? <section className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <div className="inline-flex rounded-md border border-background-300 bg-background-100 p-0.5" role="tablist" aria-label="Classes view">
          {(["calendar", "list"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)} data-testid={`bd-view-${v}`}
            className={`rounded px-3 py-1 text-xs font-semibold ${view === v ? "bg-white text-primary-800 shadow-sm" : "text-foreground-600"}`}>{v === "list" ? "List" : "Calendar"}</button>)}</div>
        {b.attention.noRoomOrTrainer ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{b.attention.noRoomOrTrainer} without room or trainer</span> : null}
      </div>
      {can && firstClass ? <div className="flex flex-wrap gap-2">
        <button type="button" className={btn} onClick={() => setDialog({ kind: "resched", cls: firstClass, scope: "from" })} data-testid="bd-change-days"><i className="ri-calendar-schedule-line" aria-hidden="true" />Change weekly days</button>
        <button type="button" className={btn} onClick={() => setDialog({ kind: "resched", cls: firstClass, scope: "shift" })} data-testid="bd-shift-batch"><i className="ri-arrow-right-double-line" aria-hidden="true" />Shift batch</button>
        <button type="button" className={`${btn} ml-auto`} onClick={() => setDialog({ kind: "class", cls: null })} data-testid="bd-extra-class">+ Extra class</button>
      </div> : can ? <button type="button" className={btn} onClick={() => setDialog({ kind: "class", cls: null })} data-testid="bd-extra-class">+ Extra class</button> : null}
      {!upcoming.length ? <p className="text-sm text-foreground-500">No upcoming classes.</p> : view === "list"
        ? <ul className="divide-y divide-background-100 rounded-lg border border-background-200 bg-white">{upcoming.slice(0, 200).map(classRow)}</ul>
        : <>
          <ClassMonth classes={upcoming} type={b.type} today={b.today} can={can} picked={picked} onPick={(c) => setPicked((p) => (p === c.id ? null : c.id))}
            onDropDay={(c, d) => { setPicked(c.id); setDialog({ kind: "resched", cls: c, scope: "once", date: d }); }} />
          {pickedClass ? <div className="rounded-t-2xl border border-background-200 bg-white p-3 shadow-[0_-8px_24px_rgba(0,0,0,0.08)]" data-testid="bd-class-sheet">
            <div className="flex items-start gap-2"><div className="min-w-0 flex-1">
              <p className="font-semibold text-foreground-900">{fmt(pickedClass.date)} · {clk(pickedClass.start)}–{clk(pickedClass.end)}<ClassTags c={pickedClass} /></p>
              <p className="break-words text-xs text-foreground-600">{pickedClass.unit ?? "No unit"} · {pickedClass.trainer ?? "No trainer"} · {pickedClass.room ?? "No room"}</p></div>
              <button type="button" className="text-foreground-500" aria-label="Close" onClick={() => setPicked(null)}><i className="ri-close-line" aria-hidden="true" /></button></div>
            {can ? <div className="mt-2 grid grid-cols-3 gap-1.5">
              {/* // rule-policy: technical batch-reschedule 2026-12-13 owner (BATCH-RESCHEDULE): "Cancel is not allowed only reschedule": a class is moved, never cancelled, from the batch screen. No configurable value. */}
              {([["ri-drag-move-2-line", "Move", () => setDialog({ kind: "resched", cls: pickedClass, scope: "once" })],
                ["ri-swap-line", "Swap trainer / room", () => setDialog({ kind: "resched", cls: pickedClass, scope: "once" })],
                ["ri-repeat-line", "From here on", () => setDialog({ kind: "resched", cls: pickedClass, scope: "from" })]] as [string, string, () => void][]).map(([icon, label, go]) =>
                <button key={label} type="button" onClick={go} data-testid="bd-sheet-action" className="rounded-lg border border-background-200 px-1 py-2 text-center text-[11px] font-semibold text-foreground-800 hover:bg-background-50">
                  <i className={`${icon} block text-xl text-primary-600`} aria-hidden="true" />{label}</button>)}
            </div> : null}
          </div> : null}
        </>}
    </section> : null}

    {tab === "units" ? <section className="space-y-2">
      <ul className="divide-y divide-background-100 rounded-lg border border-background-200 bg-white">{b.units.map((u) => <li key={u.id} className="flex flex-wrap items-start gap-x-3 gap-y-1 px-3 py-2 text-sm" data-testid="bd-unit-row">
        <span className="min-w-0 flex-1"><span className="font-semibold text-foreground-900">{u.code}</span> <span className="break-words text-foreground-600">{u.name}</span>
          <span className="block text-xs text-foreground-600">{fmt(u.start)} – {fmt(u.end)} · {u.students} student{u.students === 1 ? "" : "s"} · {u.classes} class{u.classes === 1 ? "" : "es"}{u.started ? " · started" : ""}</span></span>
        {can && !u.started ? <button type="button" className={btn} onClick={() => setDialog({ kind: "unit", unit: u })} data-testid="bd-unit-move">Move</button> : null}
      </li>)}</ul>
      <p className="text-xs text-foreground-500">Moving a unit shifts the blocks after it by the same days. A unit that has started stays (its attendance is kept with its classes).</p>
    </section> : null}

    {tab === "resources" ? <section className="space-y-3">
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <Tile label="Room now" value={b.room ?? "None"} /><Tile label="Trainer now" value={b.trainer ?? "None"} />
      </div>
      {can ? <div className="flex flex-wrap gap-2">
        <button type="button" className={primary} onClick={() => setDialog({ kind: "resources" })}>Change room / trainer</button>
      </div> : null}
      {b.attention.noRoomOrTrainer ? <div className="rounded-md border border-amber-200 bg-amber-50 p-2.5 text-xs text-amber-950" data-testid="bd-needs-attention">
        <p className="font-semibold">{b.attention.noRoomOrTrainer} class{b.attention.noRoomOrTrainer === 1 ? " has" : "es have"} students but no room or trainer (nothing was free)</p>
        <ul className="mt-1 divide-y divide-amber-100">{upcoming.filter((c) => !c.soft && (!c.roomId || !c.trainerId)).slice(0, 20).map(classRow)}</ul></div> : null}
      {b.attention.overrides.length ? <div className="space-y-2" data-testid="bd-overrides"><p className="text-sm font-semibold text-foreground-900">Saved over a clash (Override)</p>
        {b.attention.overrides.map((o) => <div key={o.id} className="rounded-md border border-orange-200 bg-orange-50 p-2.5 text-xs text-orange-950">
          <div className="flex flex-wrap items-start gap-2"><p className="min-w-0 flex-1 break-words"><b>{fmt(o.at)}</b> · {o.classes} class{o.classes === 1 ? "" : "es"} · Reason: {o.reason}</p>
            {can ? <button type="button" className={btn} onClick={() => void supabase.rpc("batch_override_resolve", { p_override: o.id }).then(({ error: e }) => { if (e) setError(e.message); else done("Marked as dealt with."); })}>Dealt with</button> : null}</div>
          <ul className="mt-1 list-disc pl-4">{o.clashes.slice(0, 6).map((c, i) => <li key={i} className="break-words">{c}</li>)}</ul></div>)}</div> : null}
      {!attentionCount ? <p className="text-sm text-foreground-500">Nothing needs attention.</p> : null}
    </section> : null}

    {tab === "history" ? <section>
      {!history ? <LoadingState variant="table" rows={3} columns={2} label="Loading the history" /> : !history.length ? <p className="text-sm text-foreground-500">No changes logged yet.</p>
        : <ul className="divide-y divide-background-100 rounded-lg border border-background-200 bg-white text-sm">{history.map((h) => <li key={h.id} className="px-3 py-2" data-testid="bd-history-row">
          <p className="flex flex-wrap items-center gap-x-2"><b>{h.action.replace(/_/g, " ")}</b>{h.override ? <span className="rounded-full bg-orange-100 px-1.5 text-[11px] font-semibold text-orange-900">Override</span> : null}
            <span className="text-xs text-foreground-500">{new Date(h.at).toLocaleString("en-AU", { dateStyle: "medium", timeStyle: "short" })} · {h.who ?? "System"}{h.after && typeof h.after.scope === "string" ? ` · ${h.after.scope}` : ""}</span></p>
          {h.reason ? <p className="break-words text-xs text-foreground-700">Reason: {h.reason}</p> : null}
          {h.before || h.after ? <p className="break-words text-xs text-foreground-500">{changeText(h)}</p> : null}
        </li>)}</ul>}
    </section> : null}

    {dialog?.kind === "edit" ? <EditDialog batch={b} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "pause" ? <ReasonDialog title="Pause enrolments" text={`New students can't enrol in ${b.courseCode ?? "the course"} (${(b.calendar ?? "").toUpperCase()}) until you reopen it. Students already enrolled stay.`}
      action="Pause" onClose={() => setDialog(null)} run={async (reason) => { const { error: e } = await supabase.rpc("course_enrolment_pause", { p_course: b.courseId, p_calendar: b.calendar, p_reason: reason }); if (e) return e.message; done("Enrolments paused."); return null; }} /> : null}
    {dialog?.kind === "active" ? <ReasonDialog title={b.active ? "Deactivate batch" : "Activate batch"} danger={b.active}
      text={b.active ? "Its future classes wait and give their rooms and trainers back. Classes with attendance stay. Nothing is deleted." : "Its waiting classes come back."}
      action={b.active ? "Deactivate" : "Activate"} onClose={() => setDialog(null)} run={async () => { const { error: e } = await supabase.rpc("batch_set_active", { p_batch: b.id, p_active: !b.active }); if (e) return e.message; done(b.active ? "Deactivated." : "Active again."); return null; }} /> : null}
    {dialog?.kind === "class" ? <ClassDialog batch={b} cls={dialog.cls} rooms={rooms} staff={staff} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "resched" ? <RescheduleDrawer batch={b} cls={dialog.cls} scope={dialog.scope} date0={dialog.date} rooms={rooms} staff={staff} onClose={() => setDialog(null)}
      onDone={(m) => { setPicked(null); done(m); }} onFromHere={(id) => setDialog({ kind: "fromHere", sessionId: id })} /> : null}
    {dialog?.kind === "fromHere" ? <RescheduleClassDialog sessionId={dialog.sessionId} startMode="from_here" onClose={() => setDialog(null)} onDone={(m) => { setPicked(null); done(m); }} /> : null}
    {dialog?.kind === "resources" ? <BatchResourcesDialog batchId={b.id} sessionId={dialog.session ?? null} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "unit" ? <UnitMoveDialog unit={dialog.unit} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "add" ? <EnrolInBatch studentId={dialog.studentId} open onClose={() => { setDialog(null); setAddPick(""); void load(); }} onDone={() => { setNotice("Student placed."); void load(); }} /> : null}
    {dialog?.kind === "move" ? <ChangeBatch from={{ id: b.id, name: b.name, type: b.type, courseCode: b.courseCode, calendar: b.calendar }} student={{ enrolmentId: dialog.st.enrolmentId, name: dialog.st.name }}
      onClose={() => setDialog(null)} onDone={async (m) => done(m)} /> : null}
    {dialog?.kind === "prereq" ? <PrereqMoveDialog enrolmentId={dialog.st.enrolmentId} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "start" ? <PlacementChangeDialog enrolmentId={dialog.st.enrolmentId} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "timeline" ? <StudentTimelineDrawer enrolmentId={dialog.st.enrolmentId} title={dialog.st.name} onClose={() => setDialog(null)} /> : null}
    {dialog?.kind === "remove" ? <ReasonDialog title="Remove from batch" danger text={<>{dialog.st.name} leaves this batch: future places are released. Nothing is deleted: results, attendance, documents and history stay, and the membership is archived with your reason.</>}
      action="Remove" onClose={() => setDialog(null)} run={async (reason) => { const { error: e } = await supabase.rpc("cohort_remove_member", { p_cohort: b.id, p_enrolment: dialog.st.enrolmentId, p_reason: reason }); if (e) return e.message; done(`${dialog.st.name} removed from the batch (archived).`); return null; }} /> : null}
  </div>;
}

function changeText(h: History): string {
  const keys = ["date", "start", "end", "room", "trainer", "status", "classes", "days"];
  const parts: string[] = [];
  for (const k of keys) {
    const a = h.before?.[k]; const z = h.after?.[k];
    if (z === undefined || z === null) continue;
    if (a !== undefined && a !== null && String(a) !== String(z)) parts.push(`${k}: ${String(a).slice(0, 10)} → ${String(z).slice(0, 10)}`);
    else if (a === undefined) parts.push(`${k}: ${String(z).slice(0, 36)}`);
  }
  const clashes = h.after?.clashes;
  if (Array.isArray(clashes) && clashes.length) parts.push(`clashes: ${clashes.slice(0, 3).join("; ")}${clashes.length > 3 ? "…" : ""}`);
  return parts.join(" · ");
}

/** The drawer's address /admin/lms/batch/<id> (?tab=classes&class=<id> opens a class's actions). */
export default function BatchDrawerPage() {
  const { id } = useParams<{ id: string }>();
  const [q] = useSearchParams();
  const tab = (q.get("tab") as Tab | null) ?? undefined;
  return id ? <BatchDrawerBody key={id} batchId={id} initialTab={tab} focusClass={q.get("class")} /> : null;
}
