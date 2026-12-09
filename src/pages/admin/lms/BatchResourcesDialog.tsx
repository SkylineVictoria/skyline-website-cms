// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-09): the Admin's room / trainer change for a batch, from the batch page and from the resources
// calendar. batch_resources_options lists every room and trainer with how many of the chosen classes it is busy for and the first reason;
// only free ones can be picked (a booked one too when Swap is ticked: the class holding it takes this class's one). batch_resources_set
// checks every class again, changes all or nothing, keeps the choice from the automatic assigner and logs it.
// rule-policy: technical resources-follow-students 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS): the database decides what is free; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Modal } from "@/pages/admin/components/ui";

type Opt = { id: string; name: string; busy: number; reason: string | null; current: boolean; seats?: number | null; linked?: boolean; courseTrainer?: boolean };
type Options = { classes: number; noStudents: boolean; noCourseTrainer: boolean; rooms: Opt[]; trainers: Opt[] };
type Scope = "batch" | "from" | "class";
type What = "room" | "trainer" | "both";
type Cls = { id: string; session_date: string; start_time: string; end_time: string };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const hm = (t: string) => t.slice(0, 5);
/** A busy option that Swap can still take: it is booked by another class (not closed, on leave or too small). */
const swappable = (o: Opt) => !!o.reason && /^(Booked|Teaching):/.test(o.reason);

export default function BatchResourcesDialog({ batchId, sessionId, title, onClose, onDone }: {
  batchId: string; sessionId?: string | null; title?: string; onClose: () => void; onDone: (message: string) => void;
}) {
  const [scope, setScope] = useState<Scope>(sessionId ? "class" : "batch");
  const [from, setFrom] = useState(today());
  const [one, setOne] = useState(sessionId ?? "");
  const [classes, setClasses] = useState<Cls[]>([]);
  const [what, setWhat] = useState<What>("trainer");
  const [roomId, setRoomId] = useState("");
  const [trainerId, setTrainerId] = useState("");
  const [swap, setSwap] = useState(false);
  // BATCH-DRAWER (owner 2026-12-09: "give admin full right"): a busy room / trainer can be picked with Override and a reason; the server saves
  // it, logs the clashes with the reason and lists them in the batch's Needs attention. Tell the students is kept with the change.
  const [override, setOverride] = useState(false);
  const [notify, setNotify] = useState(false);
  const [reason, setReason] = useState("");
  const [opts, setOpts] = useState<Options | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    let live = true;
    // BATCH-DRAWER (owner 2026-12-09): through batch_resources_classes (no table access for the browser; the direct read got 403).
    supabase.rpc("batch_resources_classes", { p_batch: batchId })
      .then(({ data }) => { if (live) setClasses((((data as { classes?: (Cls & { soft: boolean })[] } | null)?.classes) ?? []).filter((c) => !c.soft).slice(0, 400)); });
    return () => { live = false; };
  }, [batchId]);

  useEffect(() => {
    let live = true;
    setOpts(null); setError("");
    if (scope === "class" && !one) return;
    supabase.rpc("batch_resources_options", { p_batch: batchId, p_scope: scope, p_from: scope === "from" ? from : null, p_session: scope === "class" ? one : null })
      .then(({ data, error: e }) => { if (!live) return; if (e) setError(e.message); else setOpts(data as Options); });
    return () => { live = false; };
  }, [batchId, scope, from, one]);

  const usable = (o: Opt) => o.current || o.busy === 0 || (swap && swappable(o)) || override;
  const overridden = (o: Opt | undefined) => !!o && !o.current && o.busy > 0 && !(swap && swappable(o));
  const roomPick = opts?.rooms.find((r) => r.id === roomId);
  const trainerPick = opts?.trainers.find((t) => t.id === trainerId);
  const needsOverride = (what !== "trainer" && overridden(roomPick)) || (what !== "room" && overridden(trainerPick));
  const ready = !!opts && !opts.noStudents && (what === "trainer" || (!!roomPick && usable(roomPick))) && (what === "room" || (!!trainerPick && usable(trainerPick)))
    && (!needsOverride || !!reason.trim());

  const apply = async () => {
    if (!ready) return;
    setBusy(true); setError("");
    const { data, error: e } = await supabase.rpc("batch_resources_set", {
      p_batch: batchId, p_room: what === "trainer" ? null : roomId, p_trainer: what === "room" ? null : trainerId,
      p_scope: scope, p_from: scope === "from" ? from : null, p_session: scope === "class" ? one : null, p_swap: swap, p_reason: reason.trim() || null,
      p_override: needsOverride, p_notify: notify,
    });
    setBusy(false);
    if (e) { setError(e.message); return; }
    const r = data as { classes: number; swaps: unknown[]; override?: boolean };
    onDone(`Changed ${r.classes} class${r.classes === 1 ? "" : "es"}${r.swaps?.length ? `, swapped with ${r.swaps.length}` : ""}${r.override ? " (override logged; listed in Needs attention)" : ""}.`);
  };

  const sel = "w-full rounded-md border border-background-300 bg-white px-2 py-1.5 text-sm";
  const list = (items: Opt[], picked: string, setPicked: (id: string) => void, noun: string) => {
    // BATCH-OWN-STAFF (owner 2026-12-09: "in the drop-down show the trainer and room who are assigned"): free first, the course's own first.
    const mine = (o: Opt) => !!(o.current || o.linked || o.courseTrainer);
    const shown = [...items].sort((a, b) => Number(!usable(a)) - Number(!usable(b)) || Number(!mine(a)) - Number(!mine(b)));
    return <fieldset className="space-y-1" data-testid={`resources-${noun}-list`}>
      <legend className="text-xs font-semibold text-foreground-700">New {noun}</legend>
      <ul className="max-h-56 space-y-1 overflow-y-auto pr-1">
        {shown.map((o) => {
          const ok = usable(o);
          return <li key={o.id}>
            {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): choices from batch_resources_options; the server refuses clashes. */}
            <label className={`flex items-start gap-2 rounded-md border px-2 py-1.5 text-sm ${picked === o.id ? "border-primary-500 bg-primary-50" : "border-background-200"} ${ok ? "cursor-pointer" : "cursor-not-allowed bg-background-50 text-foreground-400"}`}>
              <input type="radio" name={`res-${noun}`} className="mt-1" disabled={!ok} checked={picked === o.id} onChange={() => setPicked(o.id)} />
              <span className="min-w-0 flex-1">
                <span className="font-medium">{o.name}</span>
                {o.current ? <span className="ml-1.5 rounded-full bg-background-100 px-1.5 text-[11px] text-foreground-600">now</span> : null}
                {o.linked || o.courseTrainer ? <span className="ml-1.5 rounded-full bg-primary-50 px-1.5 text-[11px] text-primary-800">this course</span> : null}
                {o.seats ? <span className="ml-1.5 text-xs text-foreground-500">{o.seats} seats</span> : null}
                {o.busy > 0 && !o.current ? <span className={`block break-words text-xs ${ok ? "text-amber-800" : ""}`}>
                  {opts && opts.classes > 1 ? `Busy on ${o.busy} of ${opts.classes} classes (${o.reason ?? "busy"})` : o.reason ?? "Busy"}
                  {swap && swappable(o) ? " · swap" : override ? <span className="ml-1.5 rounded-full bg-amber-100 px-1.5 text-[11px] font-semibold text-amber-900" data-testid="resources-override-badge">Override</span> : null}</span>
                  : !o.current ? <span className="block text-xs text-green-700">{opts && opts.classes > 1 ? `Free for all ${opts.classes} classes` : "Free"}</span> : null}
              </span>
            </label>
          </li>;
        })}
      </ul>
    </fieldset>;
  };

  const classLabel = useMemo(() => classes.find((c) => c.id === one), [classes, one]);
  return <Modal open title={title ?? "Change room / trainer"} width="max-w-2xl" onClose={onClose}
    footer={<div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 text-xs text-foreground-600">{opts ? `${opts.classes} class${opts.classes === 1 ? "" : "es"} with students will change.` : ""}</span>
      <button type="button" onClick={onClose} className="rounded-md border border-background-300 px-3 py-1.5 text-sm">Cancel</button>
      <button type="button" disabled={!ready || busy} onClick={() => void apply()} data-testid="resources-apply"
        className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Changing…" : "Change"}</button>
    </div>}>
    <div className="space-y-3" data-testid="batch-resources-dialog">
      <div className="grid gap-2 sm:grid-cols-3">
        <label className="text-xs font-semibold text-foreground-700">Change<select className={sel} value={what} onChange={(e) => setWhat(e.target.value as What)}>
          <option value="trainer">Trainer</option><option value="room">Room</option><option value="both">Room and trainer</option></select></label>
        <label className="text-xs font-semibold text-foreground-700">For<select className={sel} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
          <option value="batch">The whole batch</option><option value="from">From a date</option><option value="class">One class</option></select></label>
        {scope === "from" ? <label className="text-xs font-semibold text-foreground-700">From<input type="date" className={sel} value={from} min={today()} onChange={(e) => setFrom(e.target.value)} /></label>
          : scope === "class" ? <label className="text-xs font-semibold text-foreground-700">Class<select className={sel} value={one} onChange={(e) => setOne(e.target.value)}>
            <option value="">Pick a class</option>
            {one && !classLabel ? <option value={one}>This class</option> : null}
            {classes.map((c) => <option key={c.id} value={c.id}>{fmt(c.session_date)} {hm(c.start_time)}–{hm(c.end_time)}</option>)}</select></label> : <span />}
      </div>
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {!opts && !error ? <p className="text-sm text-foreground-500">{scope === "class" && !one ? "Pick a class." : "Checking what is free…"}</p> : null}
      {opts?.noStudents ? <p className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-700" data-testid="resources-no-students">
        No students in {scope === "class" ? "this class" : "these classes"}: a room and trainer are given when a student joins.</p> : null}
      {opts && opts.noCourseTrainer ? <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="resources-no-course-trainer">
        <i className="ri-alert-line mr-1" aria-hidden="true" />No trainer is linked to this course: link trainers in Staff onboarding or on the course page.</p> : null}
      {opts && !opts.noStudents ? <>
        <div className="grid gap-3 sm:grid-cols-2">
          {what !== "trainer" ? list(opts.rooms, roomId, setRoomId, "room") : null}
          {what !== "room" ? list(opts.trainers, trainerId, setTrainerId, "trainer") : null}
        </div>
        <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={swap} onChange={(e) => setSwap(e.target.checked)} />
          <span>Swap: a {what === "room" ? "room" : what === "trainer" ? "trainer" : "room or trainer"} booked by another class at that time can be picked; that class gets this batch&rsquo;s one.</span></label>
        {/* // rule-policy: technical batch-drawer 2026-12-09 owner (BATCH-DRAWER): Override lets a busy one be picked; the server logs the clashes with the reason. */}
        <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={override} onChange={(e) => setOverride(e.target.checked)} data-testid="resources-override" />
          <span>Override: pick a busy {what === "room" ? "room" : what === "trainer" ? "trainer" : "room or trainer"} anyway. The clashes are saved with your reason and shown under Needs attention.</span></label>
        <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={notify} onChange={(e) => setNotify(e.target.checked)} data-testid="resources-notify" />
          <span>Tell the students (kept with the change)</span></label>
        {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the reason is passed to batch_resources_set and logged. */}
        <label className="block text-xs font-semibold text-foreground-700">Reason (kept in the log){needsOverride ? <span className="text-red-700"> · required for an override</span> : null}
          <input className={sel} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={needsOverride ? "Why the clash is accepted" : "Optional"} data-testid="resources-reason" /></label>
      </> : null}
    </div>
  </Modal>;
}
