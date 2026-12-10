// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-09): the Admin's room / trainer change for a batch, from the batch page and from the resources
// calendar. batch_resources_options lists every room and trainer with how many of the chosen classes it is busy for and the first reason;
// only free ones can be picked (a booked one too when Swap is ticked: the class holding it takes this class's one). batch_resources_set
// checks every class again, changes all or nothing, keeps the choice from the automatic assigner and logs it.
// rule-policy: technical resources-follow-students 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS): the database decides what is free; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Modal } from "@/pages/admin/components/ui";

type Opt = { id: string; name: string; busy: number; reason: string | null; current: boolean; seats?: number | null; linked?: boolean; courseTrainer?: boolean; courseRoom?: boolean };
type Options = { classes: number; noStudents: boolean; noCourseTrainer: boolean; noCourseRoom?: boolean; rooms: Opt[]; trainers: Opt[] };
// ROOM-SEATS-COURSES (owner 2026-12-10): a room not linked to the course (courseRoom false) is offered only under Override, with a reason;
// batch_resources_set logs it with the override. Trainers are unchanged (only the course's trainers are listed).
const outside = (o: Opt) => o.courseRoom === false && !o.current;
type Scope = "batch" | "from" | "class";
type What = "room" | "trainer" | "both";
type Cls = { id: string; session_date: string; start_time: string; end_time: string };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" });
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const hm = (t: string) => t.slice(0, 5);
/** A busy option that Swap can still take: it is booked by another class (not closed, on leave or too small). */
const swappable = (o: Opt) => !!o.reason && /^(Booked|Teaching):/.test(o.reason);

export default function BatchResourcesDialog({ batchId, sessionId, title, only, onClose, onDone }: {
  batchId: string; sessionId?: string | null; title?: string; only?: "trainer" | "room"; onClose: () => void; onDone: (message: string) => void;
}) {
  const [scope, setScope] = useState<Scope>(sessionId ? "class" : "batch");
  const [from, setFrom] = useState(today());
  const [one, setOne] = useState(sessionId ?? "");
  const [classes, setClasses] = useState<Cls[]>([]);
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

  // BATCH-STAFF-SIMPLE (owner 2026-12-09: "make it simple to be changed easily"): two drop-downs set to the current trainer and room; what
  // changes is what the Admin picked differently. Date / one class, swap, override and tell-the-students are always shown below.
  const curRoom = opts?.rooms.find((o) => o.current)?.id ?? "";
  const curTrainer = opts?.trainers.find((o) => o.current)?.id ?? "";
  useEffect(() => { if (!opts) return; setRoomId((v) => v || curRoom); setTrainerId((v) => v || curTrainer); }, [opts, curRoom, curTrainer]);
  const roomChanged = !!roomId && roomId !== curRoom, trainerChanged = !!trainerId && trainerId !== curTrainer;
  const what: What = roomChanged && trainerChanged ? "both" : roomChanged ? "room" : "trainer";
  const usable = (o: Opt) => (o.current || o.busy === 0 || (swap && swappable(o)) || override) && (!outside(o) || override);
  const overridden = (o: Opt | undefined) => !!o && !o.current && ((o.busy > 0 && !(swap && swappable(o))) || outside(o));
  const roomPick = opts?.rooms.find((r) => r.id === roomId);
  const trainerPick = opts?.trainers.find((t) => t.id === trainerId);
  const needsOverride = (what !== "trainer" && overridden(roomPick)) || (what !== "room" && overridden(trainerPick));
  const ready = !!opts && !opts.noStudents && (roomChanged || trainerChanged) && (what === "trainer" || (!!roomPick && usable(roomPick))) && (what === "room" || (!!trainerPick && usable(trainerPick)))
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

  const sel = "w-full rounded-md border border-background-300 bg-white px-2 py-2 text-sm";
  const mine = (o: Opt) => !!(o.current || (o.courseRoom ?? o.linked) || o.courseTrainer);
  const label = (o: Opt) => `${o.name}${o.current ? " (now)" : ""}${!o.current && ((o.courseRoom ?? o.linked) || o.courseTrainer) ? " · this course" : ""}${outside(o) ? " · not this course" : ""}${o.seats ? ` · ${o.seats} seats` : ""}`
    + (o.current || !o.busy ? "" : ` · busy${opts && opts.classes > 1 ? ` ${o.busy}/${opts.classes}` : ""}${swap && swappable(o) ? " (swap)" : override ? " (override)" : ""}`);
  // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): choices from batch_resources_options; the server refuses clashes.
  const pick = (items: Opt[], picked: string, setPicked: (id: string) => void, noun: "trainer" | "room") => {
    const free = items.filter(usable), busyOnes = items.filter((o) => !usable(o));
    const ours = free.filter(mine), others = free.filter((o) => !mine(o));
    const why = items.find((o) => o.id === picked);
    return <label className="block text-xs font-semibold text-foreground-700" data-testid={`resources-${noun}-list`}>{noun === "trainer" ? "Trainer" : "Room"}
      <select className={sel} value={picked} onChange={(e) => setPicked(e.target.value)} data-testid={`resources-${noun}`}>
        {!picked ? <option value="">Pick a {noun}</option> : null}
        {ours.length ? <optgroup label="This course">{ours.map((o) => <option key={o.id} value={o.id}>{label(o)}</option>)}</optgroup> : null}
        {others.length ? <optgroup label={`Other ${noun}s (free)`}>{others.map((o) => <option key={o.id} value={o.id}>{label(o)}</option>)}</optgroup> : null}
        {busyOnes.length ? <optgroup label={noun === "room" ? "Busy or not this course's (tick Override below)" : "Busy (tick Override below)"}>{busyOnes.map((o) => <option key={o.id} value={o.id} disabled>{label(o)}</option>)}</optgroup> : null}
      </select>
      {why && !why.current && why.busy > 0 ? <span className="mt-0.5 block font-normal text-amber-800">{why.reason ?? "Busy"}</span> : null}
    </label>;
  };

  const classLabel = useMemo(() => classes.find((c) => c.id === one), [classes, one]);
  return <Modal open title={title ?? (only === "trainer" ? "Change trainer" : only === "room" ? "Change room" : "Change trainer / room")} width="max-w-lg" onClose={onClose}
    footer={<div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 text-xs text-foreground-600">{opts && (roomChanged || trainerChanged) ? `${opts.classes} class${opts.classes === 1 ? "" : "es"} will change.` : opts && !opts.noStudents ? `Pick a different ${only ?? "trainer or room"} to save.` : ""}</span>
      <button type="button" onClick={onClose} className="rounded-md border border-background-300 px-3 py-1.5 text-sm">Cancel</button>
      <button type="button" disabled={!ready || busy} onClick={() => void apply()} data-testid="resources-apply"
        className="rounded-md bg-primary-600 px-3 py-1.5 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save"}</button>
    </div>}>
    <div className="space-y-3" data-testid="batch-resources-dialog">
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {!opts && !error ? <p className="text-sm text-foreground-500">{scope === "class" && !one ? "Pick a class below." : "Checking what is free…"}</p> : null}
      {opts?.noStudents ? <p className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-700" data-testid="resources-no-students">
        No students in {scope === "class" ? "this class" : "these classes"}: a trainer and room are given when a student joins.</p> : null}
      {opts && opts.noCourseTrainer ? <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="resources-no-course-trainer">
        <i className="ri-alert-line mr-1" aria-hidden="true" />No trainer is linked to this course: link trainers in Staff onboarding or on the course page.</p> : null}
      {opts && opts.noCourseRoom && only !== "trainer" ? <p className="rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="resources-no-course-room">
        <i className="ri-alert-line mr-1" aria-hidden="true" />No active room is linked to this course: add the course to a room (Resources › Rooms › Courses) or tick Override.</p> : null}
      {opts && !opts.noStudents ? <div className={`grid gap-3 ${only ? "" : "sm:grid-cols-2"}`}>
        {only !== "room" ? pick(opts.trainers, trainerId, setTrainerId, "trainer") : null}
        {only !== "trainer" ? pick(opts.rooms, roomId, setRoomId, "room") : null}
      </div> : null}
      {needsOverride ? <label className="block text-xs font-semibold text-foreground-700">Reason for the override <span className="text-red-700">(required)</span>
        {/* // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value. */}
        <input className={sel} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={roomPick && outside(roomPick) ? "Why this course uses a room that is not its own" : "Why the clash is accepted"} data-testid="resources-reason" /></label> : null}
      {/* BATCH-STAFF-OPTIONS-OPEN (owner 2026-12-09: "always have this open so the user knows he has to pick"): the options are always shown. */}
      <div className="rounded-md border border-background-200 px-3 py-2">
        <div className="space-y-2">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="text-xs font-semibold text-foreground-700">For<select className={sel} value={scope} onChange={(e) => setScope(e.target.value as Scope)}>
              <option value="batch">The whole batch</option><option value="from">From a date</option><option value="class">One class</option></select></label>
            {scope === "from" ? <label className="text-xs font-semibold text-foreground-700">From<input type="date" className={sel} value={from} min={today()} onChange={(e) => setFrom(e.target.value)} /></label>
              : scope === "class" ? <label className="text-xs font-semibold text-foreground-700">Class<select className={sel} value={one} onChange={(e) => setOne(e.target.value)}>
                <option value="">Pick a class</option>
                {one && !classLabel ? <option value={one}>This class</option> : null}
                {classes.map((c) => <option key={c.id} value={c.id}>{fmt(c.session_date)} {hm(c.start_time)}–{hm(c.end_time)}</option>)}</select></label> : null}
          </div>
          <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={swap} onChange={(e) => setSwap(e.target.checked)} />
            <span>Swap: one booked by another class at that time can be picked; that class gets this batch&rsquo;s one.</span></label>
          {/* // rule-policy: technical batch-drawer 2026-12-09 owner (BATCH-DRAWER): Override lets a busy one be picked; the server logs the clashes with the reason. */}
          <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={override} onChange={(e) => setOverride(e.target.checked)} data-testid="resources-override" />
            <span>Override: pick a busy one, or a room that is not this course&rsquo;s, anyway (saved with your reason and shown under Needs attention).</span></label>
          <label className="flex items-start gap-2 text-xs text-foreground-700"><input type="checkbox" className="mt-0.5" checked={notify} onChange={(e) => setNotify(e.target.checked)} data-testid="resources-notify" />
            <span>Tell the students</span></label>
          {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the reason is passed to batch_resources_set and logged. */}
          {!needsOverride ? <label className="block text-xs font-semibold text-foreground-700">Reason (optional, kept in the log)
            <input className={sel} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="resources-reason" /></label> : null}
        </div>
      </div>
    </div>
  </Modal>;
}
