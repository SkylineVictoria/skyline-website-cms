// TRAINER-ALL-HERE (owner, 2026-12-10: "allow to assign class in case we want to give ... all trainer scenarios covered from here"): put
// this trainer on a class of a chosen day, or take them off one. Only classes of the courses the trainer teaches are offered (the database
// refuses others too); classes with no trainer come first. Saves through batch_class_edit like the batch drawer: a preview first lists
// the clashes (trainer busy, outside their hours, time off), the Admin may go ahead anyway with the reason, which is logged.
// rule-policy: technical trainer-all-here 2026-12-10 owner (TRAINER-ALL-HERE): batch_class_edit calls with the class's own date, time and room; no configurable value.
import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import LoadingState from "@/components/ui/LoadingState";
import { supabase } from "@/pages/admin/lib/supabase";
import { KIND_STYLE, clock, dayName, fmtH, classHours, type WeekClass } from "./kit";
import DatePicker from "@/components/ui/DatePicker";

const field = "mt-1 w-full rounded-lg border border-background-300 bg-white px-2 py-1.5 text-sm";

async function edit(c: WeekClass, trainer: string | null, reason: string, preview: boolean, override: boolean) {
  const { data, error } = await supabase.rpc("batch_class_edit", { p_session: c.id, p_date: c.date, p_start: c.start, p_end: c.end, p_room: c.roomId,
    p_trainer: trainer, p_reason: reason, p_override: override, p_preview: preview, p_notify: false });
  if (error) throw new Error(error.message);
  return data as { saved: boolean; warnings: string[] };
}

/** Take a trainer off one class, or (mode "assign") pick a class of `date` to put them on. */
export default function AssignClassDialog({ staffId, name, date: firstDate, courseCodes, takeOff, onClose, onDone }: {
  staffId: string; name: string; date: string; courseCodes: string[]; takeOff?: WeekClass; onClose: () => void; onDone: (message: string) => void;
}) {
  const [date, setDate] = useState(firstDate);
  const [list, setList] = useState<WeekClass[] | null>(takeOff ? [] : null);
  const [pick, setPick] = useState<WeekClass | null>(takeOff ?? null);
  const [warnings, setWarnings] = useState<string[] | null>(null);
  const [reason, setReason] = useState("");
  const [anyway, setAnyway] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  useEffect(() => {
    if (takeOff) return;
    let live = true;
    setList(null); setPick(null); setWarnings(null);
    void supabase.rpc("resource_calendar", { p_from: date, p_to: date }).then(({ data, error: e }) => {
      if (!live) return;
      if (e) { setError(e.message); setList([]); return; }
      setList(((data ?? []) as WeekClass[]).filter((c) => c.status !== "cancelled"));
    });
    return () => { live = false; };
  }, [date, takeOff]);

  const offered = useMemo(() => (list ?? []).filter((c) => courseCodes.includes(c.courseCode) && !c.trainers.some((t) => t.id === staffId))
    .sort((a, b) => Number(a.trainers.length > 0) - Number(b.trainers.length > 0) || a.start.localeCompare(b.start)), [list, courseCodes, staffId]);
  const elsewhere = (list ?? []).filter((c) => !courseCodes.includes(c.courseCode) && !c.trainers.some((t) => t.id === staffId)).length;

  // the preview: what the database says about the change before it is saved
  useEffect(() => {
    if (!pick) { setWarnings(null); return; }
    let live = true;
    setWarnings(null); setAnyway(false); setError("");
    edit(pick, takeOff ? null : staffId, "", true, false).then((r) => { if (live) setWarnings(r.warnings ?? []); })
      .catch((e) => { if (live) { setError(e instanceof Error ? e.message : "The class could not be checked."); setWarnings([]); } });
    return () => { live = false; };
  }, [pick, staffId, takeOff]);

  const save = async () => {
    if (!pick) return;
    if (!reason.trim()) { setError("Give the reason for the change."); return; }
    setBusy(true); setError("");
    try {
      const r = await edit(pick, takeOff ? null : staffId, reason.trim(), false, anyway);
      if (!r.saved) { setWarnings(r.warnings ?? []); setBusy(false); return; }
      onDone(takeOff ? `${name} is off ${pick.unitCode ?? pick.courseCode} on ${dayName(pick.date)} ${clock(pick.start)}: the class has no trainer now.`
        : `${name} now teaches ${pick.unitCode ?? pick.courseCode} on ${dayName(pick.date)} ${clock(pick.start)}–${clock(pick.end)}.`);
    } catch (e) { setError(e instanceof Error ? e.message : "Not saved."); setBusy(false); }
  };
  const blocked = !!warnings?.length && !anyway;

  return <Modal open title={takeOff ? `Take ${name} off this class` : `Assign a class to ${name}`} width="max-w-lg" closable={!busy} onClose={() => { if (!busy) onClose(); }}
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
      <Button disabled={busy || !pick || warnings === null || blocked || !reason.trim()} onClick={() => void save()} data-testid="assign-class-save">
        {busy ? "Saving…" : takeOff ? "Take off" : "Assign"}</Button></>}>
    <div className="space-y-3 text-sm" data-testid="assign-class">
      {error ? <p role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-red-700">{error}</p> : null}
      {!takeOff ? <>
        <label className="block text-xs font-semibold text-foreground-700">Day<DatePicker type="date" className={field} value={date} onChange={(e) => e.target.value && setDate(e.target.value)} /></label>
        {!courseCodes.length ? <p className="rounded-lg border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-950">{name} has no courses yet: pick the courses they teach first (Courses column).</p>
          : list === null ? <LoadingState variant="list" rows={3} label="Loading classes" />
          : !offered.length ? <p className="rounded-lg border border-dashed border-background-300 px-3 py-4 text-center text-xs text-foreground-600">No class of {courseCodes.join(", ")} on {dayName(date)} to give {name}.{elsewhere ? ` ${elsewhere} class${elsewhere === 1 ? " is" : "es are"} of other courses (${name} does not teach them).` : ""}</p>
          : <ul className="max-h-72 space-y-1.5 overflow-auto">{offered.map((c) => <li key={c.id}>
              <label className={`flex cursor-pointer items-start gap-2 rounded-lg border p-2 ${pick?.id === c.id ? "border-primary-400 bg-primary-50" : "border-background-200 hover:bg-background-50"}`}>
                <input type="radio" name="assign-class" className="mt-1" checked={pick?.id === c.id} onChange={() => setPick(c)} />
                <span className="min-w-0 flex-1"><b className="block truncate">{clock(c.start)}–{clock(c.end)} · {c.unitCode ?? c.courseCode}{c.unitName ? ` ${c.unitName}` : ""}</b>
                  <span className="block truncate text-xs text-foreground-600">{c.cohortName ?? c.batch} · {c.room ?? "No room"} · {c.students} student{c.students === 1 ? "" : "s"} · {fmtH(classHours(c))}</span>
                  <span className="mt-0.5 flex flex-wrap gap-1"><span className={`rounded-full px-1.5 text-[11px] font-semibold ring-1 ${KIND_STYLE[c.kind].soft}`}>{KIND_STYLE[c.kind].label}</span>
                    {c.trainers.length ? <span className="rounded-full bg-background-100 px-1.5 text-[11px] text-foreground-700">replaces {c.trainers.map((t) => t.name).join(", ")}</span>
                      : <span className="rounded-full bg-red-50 px-1.5 text-[11px] font-semibold text-red-800 ring-1 ring-red-200">No trainer</span>}</span></span>
              </label></li>)}</ul>}
      </> : <p className="rounded-lg border border-background-200 bg-background-50 p-2.5"><b>{takeOff.unitCode ?? takeOff.courseCode}</b> · {dayName(takeOff.date)} {clock(takeOff.start)}–{clock(takeOff.end)} · {takeOff.cohortName ?? takeOff.batch}<br />
          <span className="text-xs text-foreground-600">The class keeps its time and room and has no trainer until you give it one.</span></p>}
      {pick ? (warnings === null ? <p className="text-xs text-foreground-500">Checking…</p>
        : warnings.length ? <div className="rounded-lg border border-amber-300 bg-amber-50 p-2.5 text-xs text-amber-950">
            <ul className="list-disc pl-4">{warnings.map((w) => <li key={w}>{w}</li>)}</ul>
            <label className="mt-2 flex items-center gap-2 font-semibold"><input type="checkbox" checked={anyway} onChange={(e) => setAnyway(e.target.checked)} />Go ahead anyway (logged with the reason)</label></div>
        : <p className="text-xs font-semibold text-emerald-800"><i className="ri-check-line" aria-hidden="true" /> No clash.</p>) : null}
      {pick ? <label className="block text-xs font-semibold text-foreground-700">Reason<input className={field} value={reason} onChange={(e) => setReason(e.target.value)} placeholder={takeOff ? "e.g. trainer on leave" : "e.g. covering for another trainer"} data-testid="assign-class-reason" /></label> : null}
    </div>
  </Modal>;
}
