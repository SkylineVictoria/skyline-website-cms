// CLASS-DELIVERY (owner, 2026-12-02: "it's the same view as Intake / Cohort: add it to the last screen so the admin can switch view; no need for
// students; show the classes delivered day by day with punch in"). Cohort / Intake › a batch › Classes delivered: each unit with its hours
// delivered against its RTO hours, and the unit's class days with Punch in (class_done; the hours come from the timetable, nothing is typed).
import LoadingState from "@/components/ui/LoadingState";
import { useCallback, useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import RescheduleClassDialog from "@/pages/admin/lms/RescheduleClassDialog";

interface UnitRow { id: string; code: string; name: string; start: string | null; end: string | null; needed: number | null; planned: number; delivered: number; classCount: number; done: number; toMark: number }
interface ClassRow { id: string; date: string; start: string; end: string; hours: number; cancelled: boolean; trainer: string | null; done: boolean; auto: boolean;
  doneBy: string | null; doneAt: string | null; started: boolean; canMark: boolean }
interface UnitDetail { id: string; ruleFrom: string; canUndo: boolean; needed: number | null; planned: number; delivered: number; classes: ClassRow[] }

const h = (n: number | null | undefined) => `${Number(n ?? 0).toLocaleString("en-AU", { maximumFractionDigits: 2 })} h`;
const fmt = (s: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const tag = "inline-block rounded-full px-2 py-0.5 text-[11px] font-semibold";

function Bar({ value, of }: { value: number; of: number | null }) {
  const p = of && of > 0 ? Math.min(100, Math.round((value / of) * 100)) : 0;
  return <div className="h-2 overflow-hidden rounded-full bg-background-200"><div className={`h-full ${p >= 100 ? "bg-green-600" : "bg-primary-500"}`} style={{ width: `${p}%` }} /></div>;
}

export default function BatchDelivery({ batchId }: { batchId: string }) {
  const [units, setUnits] = useState<UnitRow[] | null>(null);
  const [open, setOpen] = useState("");
  const [unit, setUnit] = useState<UnitDetail | null>(null);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [moving, setMoving] = useState("");

  const loadUnits = useCallback(async () => {
    const { data, error: e } = await supabase.rpc("delivery_batch", { p_batch: batchId });
    if (e) { setError(e.message); return; }
    const list = ((data as { units?: UnitRow[] })?.units ?? []);
    setUnits(list);
    setOpen((o) => list.some((u) => u.id === o) ? o : (list.find((u) => u.toMark > 0) ?? list.find((u) => u.delivered < (u.needed ?? 0) && u.done > 0) ?? list[0])?.id ?? "");
  }, [batchId]);
  useEffect(() => { setUnits(null); setUnit(null); setNotice(""); setError(""); void loadUnits(); }, [loadUnits]);
  const loadUnit = useCallback(async () => {
    if (!open) { setUnit(null); return; }
    const { data, error: e } = await supabase.rpc("delivery_unit", { p_unit_batch: open });
    if (e) { setError(e.message); return; }
    setUnit(data as UnitDetail);
  }, [open]);
  useEffect(() => { void loadUnit(); }, [loadUnit]);

  const punch = async (c: ClassRow) => {
    setBusy(c.id); setError(""); setNotice("");
    const { data, error: e } = await supabase.rpc("class_done", { p_session: c.id });
    setBusy("");
    if (e) { setError(e.message); return; }
    const r = data as { completed?: number };
    // rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY-UPCOMING): delivery text shown only; the database checks it; no configurable value.
    setNotice(`${fmt(c.date)} ${c.start}–${c.end}: ${h(c.hours)} delivered.${r.completed ? ` ${r.completed} student unit${r.completed === 1 ? "" : "s"} completed (hours reached).` : ""}`);
    await Promise.all([loadUnit(), loadUnits()]);
  };
  const undo = async (c: ClassRow) => {
    const reason = window.prompt(`Undo the punch in for ${fmt(c.date)} ${c.start}–${c.end}? Give the reason.`);
    if (!reason?.trim()) return;
    setBusy(c.id); setError(""); setNotice("");
    const { error: e } = await supabase.rpc("class_done_undo", { p_session: c.id, p_reason: reason.trim() });
    setBusy("");
    if (e) { setError(e.message); return; }
    setNotice(`${fmt(c.date)}: punch in undone.`); await Promise.all([loadUnit(), loadUnits()]);
  };

  if (!units) return error ? <p role="alert" className="text-sm text-red-700">{error}</p> : <LoadingState variant="table" rows={4} columns={5} label="Loading the units" />;
  return <div className="space-y-2 text-sm" data-testid="batch-delivery">
    {/* // rule-policy: technical class-delivery 2026-12-02 owner (CLASS-DELIVERY-UPCOMING): delivery text shown only; the database checks it; no configurable value. */}
    <p className="text-xs text-foreground-600">A unit completes only when SLIT has delivered its RTO hours and the assessment and office use are done. Punch in each class once it has started; an upcoming class can be rescheduled (one time or from here on). The hours come from the timetable.</p>
    {error ? <p role="alert" className="rounded-lg bg-red-50 p-2 text-sm text-red-700">{error}</p> : null}
    {notice ? <p role="status" className="rounded-lg bg-green-50 p-2 text-sm text-green-800">{notice}</p> : null}
    {!units.length ? <p className="text-foreground-500">No units in this batch yet.</p> : null}
    <ul className="space-y-2">{units.map((u) => <li key={u.id} className={`rounded-lg border ${open === u.id ? "border-primary-400" : "border-background-200"}`}>
      <button type="button" onClick={() => setOpen(open === u.id ? "" : u.id)} aria-expanded={open === u.id} className="block w-full p-3 text-left">
        <div className="flex items-center justify-between gap-2"><span className="font-semibold">{u.code} <span className="font-normal text-foreground-600">{u.name}</span></span>
          {u.needed && u.delivered >= u.needed ? <span className={`${tag} bg-green-100 text-green-800`}>Delivered</span>
            : u.toMark ? <span className={`${tag} bg-amber-100 text-amber-900`}>{u.toMark} to punch in</span>
            : u.done ? <span className={`${tag} bg-primary-100 text-primary-900`}>Running</span> : <span className={`${tag} bg-background-100 text-foreground-600`}>Not started</span>}</div>
        <div className="my-1.5"><Bar value={u.delivered} of={u.needed} /></div>
        <div className="text-xs text-foreground-500">{h(u.delivered)} of {u.needed ? h(u.needed) : "— (no RTO hours set)"} · {u.done} of {u.classCount} classes · {fmt(u.start)} – {fmt(u.end)}</div>
      </button>
      {open === u.id && unit?.id === u.id ? <div className="border-t border-background-200 p-2">
        {unit.needed && unit.planned < unit.needed ? <p className="mb-2 rounded-lg border border-amber-200 bg-amber-50 p-2 text-xs text-amber-900">The timetable gives {h(unit.planned)}, short of the {h(unit.needed)} needed by {h(Number(unit.needed) - unit.planned)}: add a class (Edit week, or Edit dates &amp; classes for a catch-up).</p> : null}
        <ul className="divide-y divide-background-200">{unit.classes.map((c) => <li key={c.id} className={`flex flex-wrap items-center gap-2 px-1 py-2 ${c.cancelled ? "opacity-50" : ""}`}>
          <div className="min-w-[150px] flex-1"><div className="font-semibold">{new Date(`${c.date}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" })}</div>
            <div className="text-xs text-foreground-500">{c.start}–{c.end} · {h(c.hours)}{c.trainer ? ` · ${c.trainer}` : ""}</div></div>
          {c.cancelled ? <span className={`${tag} bg-background-100 text-foreground-600`}>Cancelled</span>
            : c.done ? <span className="flex flex-wrap items-center gap-2"><span className={`${tag} bg-green-100 text-green-800`}>Delivered</span>
                <span className="text-xs text-foreground-500">{c.auto ? "before punch in started" : `${c.doneBy ?? ""}${c.doneAt ? ` · ${new Date(c.doneAt).toLocaleString("en-AU", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" })}` : ""}`}</span>
                {unit.canUndo && !c.auto ? <button type="button" className="rounded-md border border-background-300 px-2 py-1 text-xs font-semibold hover:bg-background-100" disabled={!!busy} onClick={() => void undo(c)}>Undo</button> : null}</span>
            // CLASS-RESCHEDULE-FROM-HERE (owner, 2026-12-03: "Mark delivered needs to change to Reschedule"): a class that has started is
            // punched in; an upcoming one is rescheduled (one time or from here on).
            // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): an upcoming class is rescheduled (one time or from here on) instead of marked delivered; no configurable value.
            : c.started && c.canMark ? <button type="button" data-testid="class-punch-in" className="rounded-md bg-primary-500 px-4 py-2 text-sm font-semibold text-background-50 disabled:opacity-50" disabled={!!busy} onClick={() => void punch(c)}>{busy === c.id ? "Saving…" : "Punch in"}</button>
            : !c.started ? <button type="button" data-testid="class-reschedule" className="inline-flex items-center gap-1 rounded-md border border-primary-500 bg-background-50 px-4 py-2 text-sm font-semibold text-primary-700 hover:bg-primary-50 disabled:opacity-50" disabled={!!busy} onClick={() => { setNotice(""); setError(""); setMoving(c.id); }}><i className="ri-calendar-event-line" aria-hidden="true" />Reschedule</button>
            : <span className={`${tag} bg-amber-100 text-amber-900`}>Not punched in</span>}
        </li>)}
        {!unit.classes.length ? <li className="p-3 text-center text-foreground-500">No classes in this unit.</li> : null}</ul>
        <p className="mt-1 text-xs text-foreground-500">Classes before {fmt(unit.ruleFrom)} count as delivered.</p>
      </div> : null}
    </li>)}</ul>
    {/* // rule-policy: technical class-reschedule-from-here 2026-12-03 owner (CLASS-RESCHEDULE-FROM-HERE): an upcoming class is rescheduled (one time or from here on) instead of marked delivered; no configurable value. */}
    {moving ? <RescheduleClassDialog sessionId={moving} onClose={() => setMoving("")} onDone={(msg) => { setMoving(""); setNotice(msg); void Promise.all([loadUnit(), loadUnits()]); }} /> : null}
  </div>;
}
