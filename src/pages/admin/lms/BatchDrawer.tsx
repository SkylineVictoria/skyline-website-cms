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

export type BatchClass = { id: string; date: string; start: string; end: string; unitId: string | null; unit: string | null; unitBatchId: string | null; roomId: string | null; room: string | null;
  trainerId: string | null; trainer: string | null; soft: boolean; hold: boolean; manual: boolean; status: string; past: boolean; override: boolean };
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

/** Book now: hold a room and trainer on weeks with no students yet (kept until Release). */
function HoldDialog({ batch, rooms, staff, onClose, onDone }: { batch: BatchView; rooms: Pick[]; staff: Pick[]; onClose: () => void; onDone: (m: string) => void }) {
  const empty = batch.classes.filter((c) => c.soft && !c.past);
  const [from, setFrom] = useState(empty[0]?.date ?? batch.today);
  const [to, setTo] = useState(empty.length ? empty[Math.min(empty.length - 1, 9)].date : addDays(batch.today, 27));
  const [room, setRoom] = useState(batch.roomId ?? ""); const [trainer, setTrainer] = useState(batch.trainerId ?? "");
  const [warn, setWarn] = useState<{ classes: number; warnings: string[] } | null>(null); const [override, setOverride] = useState(false);
  const [reason, setReason] = useState(""); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  useEffect(() => { setWarn(null); setOverride(false); }, [from, to, room, trainer]);
  const call = async (preview: boolean) => {
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("batch_resources_hold", { p_batch: batch.id, p_from: from, p_to: to, p_room: room || null, p_trainer: trainer || null,
      p_reason: reason.trim() || null, p_override: override, p_preview: preview });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { saved: boolean; classes: number; warnings: string[] };
    if (r.saved) { onDone(`Booked ${r.classes} class${r.classes === 1 ? "" : "es"} ahead; kept until you Release them.`); return; }
    setWarn({ classes: r.classes, warnings: r.warnings ?? [] });
  };
  return <Modal open title="Book now (no students yet)" width="max-w-xl" onClose={onClose} footer={<div className="flex flex-wrap justify-end gap-2">
    <button type="button" className={btn} onClick={onClose}>Cancel</button>
    {!warn ? <button type="button" className={primary} disabled={busy || (!room && !trainer)} onClick={() => void call(true)} data-testid="bd-hold-check">{busy ? "Checking…" : "Check"}</button>
      : <button type="button" className={primary} disabled={busy || !warn.classes || !reason.trim() || (!!warn.warnings.length && !override)} onClick={() => void call(false)} data-testid="bd-hold-save">{busy ? "Booking…" : "Book"}</button>}</div>}>
    <div className="space-y-3 text-sm" data-testid="bd-hold-dialog">
      <p className="text-foreground-700">Holds the room and trainer on this batch&rsquo;s classes that have no students yet, so nobody else takes them. Kept until Release.</p>
      <div className="grid grid-cols-1 gap-2 sm:grid-cols-2">
        <label className="text-xs font-semibold text-foreground-700">From<input type="date" className={inp} value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="text-xs font-semibold text-foreground-700">To<input type="date" className={inp} value={to} min={from} onChange={(e) => setTo(e.target.value)} /></label>
        <label className="text-xs font-semibold text-foreground-700">Room<select className={inp} value={room} onChange={(e) => setRoom(e.target.value)}><option value="">Keep</option>{rooms.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
        <label className="text-xs font-semibold text-foreground-700">Trainer<select className={inp} value={trainer} onChange={(e) => setTrainer(e.target.value)}><option value="">Keep</option>{staff.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</select></label>
      </div>
      {warn ? <p className="text-xs text-foreground-700">{warn.classes ? `${warn.classes} class${warn.classes === 1 ? "" : "es"} with no students in these weeks.` : "No class without students in these weeks."}</p> : null}
      <OverrideBox warnings={warn?.warnings ?? []} override={override} setOverride={setOverride} />
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      <label className="block text-xs font-semibold text-foreground-700">Reason (required, kept in the log)<input className={inp} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="bd-hold-reason" /></label>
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

const Tile = ({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) => <div className="min-w-0 rounded-lg border border-background-200 bg-white p-3">
  <p className="text-[11px] font-semibold uppercase tracking-wide text-foreground-500">{label}</p><p className="mt-0.5 break-words text-lg font-semibold text-foreground-950">{value}</p>
  {sub ? <p className="text-xs text-foreground-600">{sub}</p> : null}</div>;

type Tab = "overview" | "students" | "classes" | "units" | "resources" | "history";
type Dialog = { kind: "edit" } | { kind: "pause" } | { kind: "active" } | { kind: "class"; cls: BatchClass | null } | { kind: "cancel"; cls: BatchClass } | { kind: "resources"; session?: string | null }
  | { kind: "hold" } | { kind: "release" } | { kind: "unit"; unit: Unit } | { kind: "add"; studentId: string } | { kind: "move"; st: Student } | { kind: "prereq"; st: Student }
  | { kind: "start"; st: Student } | { kind: "timeline"; st: Student } | { kind: "remove"; st: Student } | null;

export function BatchDrawerBody({ batchId, initialTab = "overview", focusClass }: { batchId: string; initialTab?: Tab; focusClass?: string | null }) {
  const [b, setB] = useState<BatchView | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState("");
  const [tab, setTab] = useState<Tab>(initialTab);
  const [view, setView] = useState<"list" | "week">("list");
  const [weekOf, setWeekOf] = useState(0);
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
    if (c && b.canManage) { setTab("classes"); setDialog({ kind: "class", cls: c }); }
  }, [focusClass, b]);
  const done = (m: string) => { setDialog(null); setNotice(m); void load(); };
  const upcoming = useMemo(() => (b?.classes ?? []).filter((c) => !c.past), [b]);
  const weeks = useMemo(() => {
    const m = new Map<string, BatchClass[]>();
    for (const c of upcoming) { const d = new Date(`${c.date}T00:00:00Z`); const dow = d.getUTCDay() || 7; const k = addDays(c.date, 1 - dow); m.set(k, [...(m.get(k) ?? []), c]); }
    return [...m.entries()].sort(([a], [z]) => a.localeCompare(z));
  }, [upcoming]);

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
        <span className="block break-words text-xs text-foreground-600">{c.soft ? (c.hold ? "Booked ahead" : "No students (nothing booked)")
          : <>{c.room ?? <b className="text-amber-900">No room free</b>} · {c.trainer ?? <b className="text-amber-900">No trainer free</b>}</>}
          {c.hold ? <span className="ml-1.5 rounded-full bg-primary-50 px-1.5 text-[11px] text-primary-800">Held</span> : null}
          {c.override ? <span className="ml-1.5 rounded-full bg-orange-100 px-1.5 text-[11px] font-semibold text-orange-900">Override</span> : null}</span>
      </span>
      {can && !c.past ? <MoreMenu testid="bd-class-menu" items={[
        { label: "Change date, time, room or trainer", onClick: () => setDialog({ kind: "class", cls: c }) },
        { label: "Change room / trainer (with options)", onClick: () => setDialog({ kind: "resources", session: c.id }), hidden: c.soft },
        { label: "Cancel class", danger: true, onClick: () => setDialog({ kind: "cancel", cls: c }) },
      ]} /> : null}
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
          {(["list", "week"] as const).map((v) => <button key={v} type="button" role="tab" aria-selected={view === v} onClick={() => setView(v)}
            className={`rounded px-3 py-1 text-xs font-semibold ${view === v ? "bg-white text-primary-800 shadow-sm" : "text-foreground-600"}`}>{v === "list" ? "List" : "Week"}</button>)}</div>
        {b.attention.noRoomOrTrainer ? <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-900">{b.attention.noRoomOrTrainer} without room or trainer</span> : null}
        {can ? <button type="button" className={`${btn} ml-auto`} onClick={() => setDialog({ kind: "class", cls: null })} data-testid="bd-extra-class">+ Extra class</button> : null}
      </div>
      {!upcoming.length ? <p className="text-sm text-foreground-500">No upcoming classes.</p> : view === "list"
        ? <ul className="divide-y divide-background-100 rounded-lg border border-background-200 bg-white">{upcoming.slice(0, 200).map(classRow)}</ul>
        : (() => {
          const i = Math.min(weekOf, weeks.length - 1); const [mon, list] = weeks[i];
          return <div className="space-y-2">
            <div className="flex items-center gap-2 text-sm"><button type="button" className={btn} disabled={i === 0} onClick={() => setWeekOf(i - 1)} aria-label="Previous week">‹</button>
              <span className="font-semibold">Week of {fmt(mon)}</span><button type="button" className={btn} disabled={i >= weeks.length - 1} onClick={() => setWeekOf(i + 1)} aria-label="Next week">›</button></div>
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-5">{[0, 1, 2, 3, 4, 5, 6].map((d) => { const day = addDays(mon, d); const cs = list.filter((c) => c.date === day);
              if (d > 4 && !cs.length) return null;
              return <div key={day} className="min-w-0 rounded-md border border-background-200 bg-white"><p className="border-b border-background-100 px-2 py-1 text-xs font-semibold text-foreground-700">{fmt(day)}</p>
                <ul className="divide-y divide-background-100">{cs.length ? cs.map(classRow) : <li className="px-2 py-2 text-xs text-foreground-400">No class</li>}</ul></div>; })}</div>
          </div>;
        })()}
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
        <button type="button" className={btn} onClick={() => setDialog({ kind: "hold" })} data-testid="bd-book-now">Book now (no students yet)</button>
        {b.classes.some((c) => c.hold && !c.past) ? <button type="button" className={btn} onClick={() => setDialog({ kind: "release" })} data-testid="bd-release">Release booking</button> : null}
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
    {dialog?.kind === "cancel" ? <ReasonDialog title="Cancel class" danger text={`${fmt(dialog.cls.date)} ${hm(dialog.cls.start)}–${hm(dialog.cls.end)}${dialog.cls.unit ? ` · ${dialog.cls.unit}` : ""}. A class with attendance can't be cancelled.`}
      action="Cancel class" onClose={() => setDialog(null)} run={async (reason) => { const { error: e } = await supabase.rpc("batch_class_cancel", { p_session: dialog.cls.id, p_reason: reason }); if (e) return e.message; done("Class cancelled."); return null; }} /> : null}
    {dialog?.kind === "resources" ? <BatchResourcesDialog batchId={b.id} sessionId={dialog.session ?? null} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "hold" ? <HoldDialog batch={b} rooms={rooms} staff={staff} onClose={() => setDialog(null)} onDone={done} /> : null}
    {dialog?.kind === "release" ? <ReasonDialog title="Release booking" text="The room and trainer held on classes with no students go back; a class gets them again when a student joins." action="Release"
      onClose={() => setDialog(null)} run={async (reason) => { const { data, error: e } = await supabase.rpc("batch_resources_release", { p_batch: b.id, p_reason: reason }); if (e) return e.message; done(`Released ${(data as { released: number }).released} classes.`); return null; }} /> : null}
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
