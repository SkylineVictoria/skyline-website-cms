// RESOURCES-FOLLOW-STUDENTS (owner 2026-12-09): the Admin's room / trainer change for a batch, from the batch page and from the resources
// calendar. batch_resources_options lists every room and trainer with how many of the chosen classes it is busy for and the first reason;
// only free ones can be picked (a booked one too when Swap is ticked: the class holding it takes this class's one). batch_resources_set
// checks every class again, changes all or nothing, keeps the choice from the automatic assigner and logs it.
// rule-policy: technical resources-follow-students 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS): the database decides what is free; no configurable value.
import { rtoZone } from "@/lib/brandText";
import { useEffect, useMemo, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { Modal } from "@/pages/admin/components/ui";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

type Opt = { id: string; name: string; busy: number; reason: string | null; current: boolean; seats?: number | null; linked?: boolean; courseTrainer?: boolean; courseRoom?: boolean };
type Options = { classes: number; noStudents: boolean; noCourseTrainer: boolean; noCourseRoom?: boolean; rooms: Opt[]; trainers: Opt[] };
// ROOM-SEATS-COURSES (owner 2026-12-10): a room not linked to the course (courseRoom false) is offered only under Override, with a reason;
// batch_resources_set logs it with the override. Trainers are unchanged (only the course's trainers are listed).
const outside = (o: Opt) => o.courseRoom === false && !o.current;
type Scope = "batch" | "from" | "class";
type What = "room" | "trainer" | "both";
type Cls = { id: string; session_date: string; start_time: string; end_time: string };

const today = () => new Date().toLocaleDateString("en-CA", { timeZone: rtoZone() });
const fmt = (d: string) => new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short", year: "numeric" });
const hm = (t: string) => t.slice(0, 5);
/** A busy option that Swap can still take: it is booked by another class (not closed, on leave or too small). */
const swappable = (o: Opt) => !!o.reason && /^(Booked|Teaching):/.test(o.reason);

export default function BatchResourcesDialog({ batchId, sessionId, sessionDate, title, only, onClose, onDone }: {
  batchId: string; sessionId?: string | null; sessionDate?: string | null; title?: string; only?: "trainer" | "room"; onClose: () => void; onDone: (message: string) => void;
}) {
  // FUTURE-ONLY-CHANGE (owner 2026-12-17: "cant change past nor whole batch we can change future so give option of from a date only"):
  // a batch-wide change is from a date (today or later) on; a class's change is that class, or it and the later ones. No "Whole batch".
  // rule-policy: technical future-only-change 2026-12-17 owner (FUTURE-ONLY-CHANGE): trainer / room changes from a date or for one class; no configurable value.
  const [scope, setScope] = useState<Scope>(sessionId ? "class" : "from");
  const [from, setFrom] = useState(today());
  // EASY-CHANGE (owner 2026-12-13: "simple solution dumb people can change room and trainers"): the tab opened (trainer or room).
  const [tab, setTab] = useState<"trainer" | "room">(only ?? "trainer");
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
  // CHANGE-CONFIRM (owner 2026-12-15: "its grayed out and it must show proper popup what its going to do same with ROOM too"): a greyed Save says
  // why next to it, and Save opens a popup listing what changes (old -> new), which classes, swap / override / tell the students; Yes saves.
  // rule-policy: technical change-confirm 2026-12-15 owner (CHANGE-CONFIRM): a confirmation of the same batch_resources_set call; no configurable value.
  const [confirm, setConfirm] = useState(false);
  // BATCH-BACKUPS (owner 2026-12-15): the batch's backup trainers / rooms come first in their list, tagged Backup.
  const [backupIds, setBackupIds] = useState<string[]>([]);
  useEffect(() => { let live = true; void supabase.rpc("batch_backup_list", { p_batch: batchId }).then(({ data }) => {
    const x = (data ?? {}) as { trainers?: { id: string }[]; rooms?: { id: string }[] };
    if (live) setBackupIds([...(x.trainers ?? []), ...(x.rooms ?? [])].map((y) => y.id)); }); return () => { live = false; }; }, [batchId]);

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
    setBusy(false); setConfirm(false);
    if (e) { setError(e.message); return; }
    const r = data as { classes: number; swaps: unknown[]; override?: boolean };
    onDone(`Changed ${r.classes} class${r.classes === 1 ? "" : "es"}${r.swaps?.length ? `, swapped with ${r.swaps.length}` : ""}${r.override ? " (override logged; listed in Needs attention)" : ""}.`);
  };

  // EASY-CHANGE (owner 2026-12-13: "Allow to change trainer room from calendar still not easy to change plz make it simple solution dumb
  // people can change room and trainers"): what is there now on top, two tabs (Trainer / Room), the free ones as big buttons to tap (this
  // course's first; busy ones folded with why), then "Which classes?" as three buttons, and one Save that says what changes. Swap, Override
  // and the reason are under More options. The database (batch_resources_options / batch_resources_set) still decides and checks everything.
  // rule-policy: technical easy-change 2026-12-13 owner (EASY-CHANGE): layout only; the database decides what is free; no configurable value.
  const field = "w-full rounded-md border border-background-300 bg-white px-2 py-2 text-sm";
  const mine = (o: Opt) => !!(o.current || (o.courseRoom ?? o.linked) || o.courseTrainer);
  const items = tab === "trainer" ? opts?.trainers ?? [] : opts?.rooms ?? [];
  const picked = tab === "trainer" ? trainerId : roomId;
  const setPicked = tab === "trainer" ? setTrainerId : setRoomId;
  const free = items.filter((o) => o.current || usable(o)).sort((a, b) => Number(b.current) - Number(a.current) || Number(backupIds.includes(b.id)) - Number(backupIds.includes(a.id)) || Number(mine(b)) - Number(mine(a)) || a.name.localeCompare(b.name));
  const busyOnes = items.filter((o) => !o.current && !usable(o));
  const curName = (list: Opt[] | undefined) => list?.find((o) => o.current)?.name ?? "None";
  const pickedName = (list: Opt[] | undefined, id: string) => list?.find((o) => o.id === id)?.name ?? "";
  const changes = [trainerChanged ? `Trainer: ${curName(opts?.trainers)} → ${pickedName(opts?.trainers, trainerId)}` : "", roomChanged ? `Room: ${curName(opts?.rooms)} → ${pickedName(opts?.rooms, roomId)}` : ""].filter(Boolean);
  const busyPick = tab === "trainer" ? trainerPick : roomPick;
  const blocker = !opts ? (error ? "" : scope === "class" && !one ? "Pick the class first (3. Which classes?)." : "Checking who and what is free…")
    : opts.noStudents ? "No students in these classes yet: a trainer and room are given when a student joins."
    : !roomChanged && !trainerChanged ? `${curName(tab === "trainer" ? opts.trainers : opts.rooms)} is the ${tab} now: tap another ${tab} above${tab === "trainer" ? " (or Room to change the room)" : " (or Trainer to change the trainer)"}.`
    : busyPick && !busyPick.current && !usable(busyPick) ? `${busyPick.name} is busy: tick Swap or Override under More options.`
    : needsOverride && !reason.trim() ? "Write the reason for the override." : "";
  const scopeText = !opts ? "" : scope === "batch" ? `every coming class of the batch (${opts.classes} class${opts.classes === 1 ? "" : "es"})`
    : scope === "from" ? `${opts.classes} class${opts.classes === 1 ? "" : "es"} from ${fmt(from)} on`
    : (() => { const c = classes.find((x) => x.id === one); return c ? `only the class on ${fmt(c.session_date)}, ${hm(c.start_time)}–${hm(c.end_time)}` : "only this class"; })();
  const classLabel = useMemo(() => classes.find((c) => c.id === one), [classes, one]);
  const thisClass = sessionId ? classes.find((c) => c.id === sessionId) : undefined;
  const scopeBtn = (v: Scope, text: string, sub: string) => <button key={v} type="button" aria-pressed={scope === v} onClick={() => { setScope(v); const d = sessionDate ?? thisClass?.session_date; if (v === "from" && d) setFrom(d > today() ? d : today()); }} data-testid={`resources-scope-${v}`}
    className={`rounded-lg border px-3 py-2 text-left text-sm ${scope === v ? "border-primary-500 bg-primary-50 font-semibold text-primary-800 ring-1 ring-primary-500" : "border-background-300 bg-white text-foreground-800 hover:bg-background-50"}`}>
    {text}<span className="block text-xs font-normal text-foreground-500">{sub}</span></button>;

  return <Modal open title={title ?? "Change trainer or room"} width="max-w-lg" onClose={onClose}
    footer={<div className="flex flex-wrap items-center gap-2">
      <span className="min-w-0 flex-1 text-xs text-foreground-600" data-testid="resources-summary">{ready ? <>{changes.join(" · ")}<br />{opts?.classes} class{opts?.classes === 1 ? "" : "es"}</> : blocker ? <span className="font-semibold text-amber-800"><i className="ri-information-line mr-1" aria-hidden="true" />{blocker}</span> : null}</span>
      <button type="button" onClick={onClose} className="rounded-md border border-background-300 px-3 py-2 text-sm">Cancel</button>
      <button type="button" disabled={!ready || busy} onClick={() => setConfirm(true)} data-testid="resources-apply"
        className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : "Save change"}</button>
    </div>}>
    <div className="space-y-4" data-testid="batch-resources-dialog">
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      {opts ? <div className="grid grid-cols-2 gap-2 rounded-lg border border-background-200 bg-background-50 p-3 text-sm" data-testid="resources-now">
        <div><span className="block text-xs text-foreground-500">Trainer now</span><span className="font-semibold text-foreground-950">{curName(opts.trainers)}</span></div>
        <div><span className="block text-xs text-foreground-500">Room now</span><span className="font-semibold text-foreground-950">{curName(opts.rooms)}</span></div>
      </div> : null}

      <div>
        <p className="mb-1.5 text-sm font-semibold text-foreground-900">1. What do you want to change?</p>
        <div className="grid grid-cols-2 gap-2">
          {(["trainer", "room"] as const).map((t) => <button key={t} type="button" aria-pressed={tab === t} onClick={() => setTab(t)} data-testid={`resources-tab-${t}`}
            className={`flex items-center justify-center gap-1.5 rounded-lg border px-3 py-2.5 text-sm font-semibold ${tab === t ? "border-primary-500 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-800 hover:bg-background-50"}`}>
            <i className={t === "trainer" ? "ri-user-line" : "ri-door-open-line"} aria-hidden="true" />{t === "trainer" ? "Trainer" : "Room"}
            {(t === "trainer" ? trainerChanged : roomChanged) ? <i className="ri-check-line" aria-hidden="true" /> : null}</button>)}
        </div>
      </div>

      <div>
        <p className="mb-1.5 text-sm font-semibold text-foreground-900">2. Tap the new {tab}</p>
        {!opts && !error ? <p className="text-sm text-foreground-500">{scope === "class" && !one ? "Pick a class below first." : "Checking who and what is free…"}</p> : null}
        {opts?.noStudents ? <p className="rounded-md border border-background-200 bg-background-50 px-3 py-2 text-sm text-foreground-700" data-testid="resources-no-students">
          No students in {scope === "class" ? "this class" : "these classes"}: a trainer and room are given when a student joins.</p> : null}
        {opts && opts.noCourseTrainer && tab === "trainer" ? <p className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="resources-no-course-trainer">
          <i className="ri-alert-line mr-1" aria-hidden="true" />No trainer is linked to this course: link trainers in Staff onboarding or on the course page.</p> : null}
        {opts && opts.noCourseRoom && tab === "room" ? <p className="mb-2 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-900" data-testid="resources-no-course-room">
          <i className="ri-alert-line mr-1" aria-hidden="true" />No active room is linked to this course: add one in the course&rsquo;s Rooms, or use More options › Override.</p> : null}
        {opts && !opts.noStudents ? <ul className="space-y-1.5" data-testid={`resources-${tab}-list`}>
          {free.map((o) => { const on = picked === o.id; return <li key={o.id}>
            <button type="button" onClick={() => setPicked(o.id)} aria-pressed={on} data-testid={`resources-${tab}-option`}
              className={`flex w-full items-center gap-3 rounded-lg border px-3 py-2.5 text-left text-sm ${on ? "border-primary-500 bg-primary-50 ring-1 ring-primary-500" : "border-background-300 bg-white hover:bg-background-50"}`}>
              <i className={`${on ? "ri-radio-button-fill text-primary-600" : "ri-checkbox-blank-circle-line text-foreground-400"} text-lg`} aria-hidden="true" />
              <span className="min-w-0 flex-1"><span className="block truncate font-semibold text-foreground-950">{o.name}</span>
                <span className="block text-xs text-foreground-500">{[o.current ? "Now" : "", backupIds.includes(o.id) && !o.current ? "Backup" : "", mine(o) && !o.current ? "This course" : "", outside(o) ? "Not this course's room" : "", o.seats ? `${o.seats} seats` : "", o.busy && !o.current ? `busy ${o.busy}/${opts.classes} (${swap && swappable(o) ? "swap" : "override"})` : ""].filter(Boolean).join(" · ")}</span></span>
              {o.current ? <span className="rounded-full bg-background-200 px-2 py-0.5 text-xs font-semibold text-foreground-700">Now</span>
                : !o.busy ? <span className="rounded-full bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-800">Free</span> : null}
            </button></li>; })}
          {free.length <= 1 ? <li className="rounded-lg border border-dashed border-background-300 px-3 py-2 text-sm text-foreground-600">No other {tab} is free for {opts.classes === 1 ? "this class" : "these classes"}.</li> : null}
        </ul> : null}
        {opts && !opts.noStudents && busyOnes.length ? <details className="mt-2 text-xs text-foreground-600">
          <summary className="cursor-pointer font-semibold">Busy {tab}s ({busyOnes.length}) and why</summary>
          <ul className="mt-1 space-y-0.5">{busyOnes.map((o) => <li key={o.id} className="flex justify-between gap-2 rounded px-2 py-1 text-foreground-500"><span className="truncate">{o.name}</span><span className="shrink-0">{outside(o) && !o.busy ? "Not this course's" : o.reason ?? "Busy"}</span></li>)}</ul>
        </details> : null}
      </div>

      <div>
        <p className="mb-1.5 text-sm font-semibold text-foreground-900">{sessionId ? "3. Which classes?" : "3. From which date?"}</p>
        {sessionId ? <div className={"grid gap-2 sm:grid-cols-2"}>
          {scopeBtn("class", "Only this class", thisClass ? `${fmt(thisClass.session_date)}` : "Just this one")}
          {scopeBtn("from", "This and later", "Every class from this one")}
        </div> : <p className="text-xs text-foreground-600">Every class from the date you pick on. Past classes stay as they were.</p>}
        {scope === "from" ? <label className="mt-2 block text-xs font-semibold text-foreground-700">From<DatePicker type="date" className={field} value={from} min={today()} onChange={(e) => setFrom(e.target.value)} /></label>
          : scope === "class" && !sessionId ? <label className="mt-2 block text-xs font-semibold text-foreground-700">Class<SearchableSelect className={field} value={one} onChange={(e) => setOne(e.target.value)}>
            <option value="">Pick a class</option>
            {one && !classLabel ? <option value={one}>This class</option> : null}
            {classes.map((c) => <option key={c.id} value={c.id}>{fmt(c.session_date)} {hm(c.start_time)}–{hm(c.end_time)}</option>)}</SearchableSelect></label> : null}
      </div>

      <label className="flex items-center gap-2 text-sm text-foreground-800"><input type="checkbox" checked={notify} onChange={(e) => setNotify(e.target.checked)} data-testid="resources-notify" />Tell the students</label>
      {needsOverride ? <label className="block text-xs font-semibold text-foreground-700">Reason for the override <span className="text-red-700">(required)</span>
        {/* // rule-policy: technical room-seats-courses 2026-12-10 owner (ROOM-SEATS-COURSES): seats and courses of a room; the database decides; no configurable value. */}
        <input className={field} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} placeholder={roomPick && outside(roomPick) ? "Why this course uses a room that is not its own" : "Why the clash is accepted"} data-testid="resources-reason" /></label> : null}
      <details className="rounded-md border border-background-200 px-3 py-2 text-xs text-foreground-700" open={swap || override}>
        <summary className="cursor-pointer font-semibold">More options</summary>
        <div className="mt-2 space-y-2">
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={swap} onChange={(e) => setSwap(e.target.checked)} />
            <span>Swap: pick one booked by another class at that time; that class gets this batch&rsquo;s one.</span></label>
          {/* // rule-policy: technical batch-drawer 2026-12-09 owner (BATCH-DRAWER): Override lets a busy one be picked; the server logs the clashes with the reason. */}
          <label className="flex items-start gap-2"><input type="checkbox" className="mt-0.5" checked={override} onChange={(e) => setOverride(e.target.checked)} data-testid="resources-override" />
            <span>Override: pick a busy one, or a room that is not this course&rsquo;s, anyway (saved with your reason and shown under Needs attention).</span></label>
          {/* // rule-policy: technical prereq-on-demand 2026-12-09 owner (RESOURCES-FOLLOW-STUDENTS + PREREQ-ON-DEMAND): the reason is passed to batch_resources_set and logged. */}
          {!needsOverride ? <label className="block font-semibold">Reason (optional, kept in the log)
            <input className={field} value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} data-testid="resources-reason" /></label> : null}
        </div>
      </details>
    </div>
    {confirm && opts ? <Modal open title={`Change the ${what === "both" ? "trainer and room" : what}?`} width="max-w-md" onClose={() => !busy && setConfirm(false)}
      footer={<div className="flex justify-end gap-2">
        <button type="button" disabled={busy} onClick={() => setConfirm(false)} className="rounded-md border border-background-300 px-3 py-2 text-sm">Back</button>
        <button type="button" disabled={busy} onClick={() => void apply()} data-testid="resources-confirm"
          className="rounded-md bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Saving…" : `Yes, change ${scope === "class" ? "this class" : `${opts.classes} class${opts.classes === 1 ? "" : "es"}`}`}</button></div>}>
      <div className="space-y-3 text-sm text-foreground-800" data-testid="resources-confirm-box">
        <ul className="space-y-1.5">
          {trainerChanged ? <li className="rounded-lg border border-background-200 bg-white px-3 py-2"><i className="ri-user-line mr-1.5 text-foreground-500" aria-hidden="true" />Trainer: <b>{curName(opts.trainers)}</b><i className="ri-arrow-right-line mx-1.5" aria-hidden="true" /><b className="text-primary-800">{pickedName(opts.trainers, trainerId)}</b></li> : null}
          {roomChanged ? <li className="rounded-lg border border-background-200 bg-white px-3 py-2"><i className="ri-door-open-line mr-1.5 text-foreground-500" aria-hidden="true" />Room: <b>{curName(opts.rooms)}</b><i className="ri-arrow-right-line mx-1.5" aria-hidden="true" /><b className="text-primary-800">{pickedName(opts.rooms, roomId)}</b></li> : null}
        </ul>
        <p><b>Which classes:</b> {scopeText}.</p>
        <ul className="list-disc space-y-1 pl-5 text-xs text-foreground-700">
          {swap ? <li>Swap: a class that holds the new {what === "room" ? "room" : what === "trainer" ? "trainer" : "trainer or room"} at the same time gets this batch&rsquo;s one.</li> : null}
          {needsOverride ? <li className="text-amber-800">Override: saved even though it clashes; logged with your reason (&ldquo;{reason.trim()}&rdquo;) and shown under Needs attention.</li> : null}
          <li>{notify ? "The students are told about the change." : "The students are not told."}</li>
          <li>Every class is checked again when you save: all of them change, or none.</li>
        </ul>
        {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-800">{error}</p> : null}
      </div>
    </Modal> : null}
  </Modal>;
}
