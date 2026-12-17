// UNIT-STATUS-WITH-DATES (owner 2026-12-17: "allow me to change status of unit with student which is not working check why it's not
// changing"). Why it did not change: avetmiss_unit_results_save sent the status code only, and for a unit with no activity dates yet the
// database (lms_unit_students_avetmiss, AVETMISS NAT00120) refuses it with "AVETMISS details missing: activity start date, activity end date";
// the message showed at the top of the unit table and the drop-down snapped back. This drawer saves the status first as it is (a unit that
// already has its dates keeps them); when the database asks for the dates, it shows them, filled with the unit's planned dates, for the
// admin to check and save again. The database still checks every code, date and detail and its message is shown as it is.
// rule-policy: technical unit-status-with-dates 2026-12-17 owner (UNIT-STATUS-WITH-DATES): the status and the dates the database asks for; no configurable value.
import { useState } from "react";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { avetmissOptions, useAvetmissCodes } from "@/lib/avetmissCodes";
import { btnGhost, btnPrimary, dayShort, field, melbourneToday } from "./batchUtil";
import { asksForDates, unitStageOf, unitStageText, unitStatusBlocked, unitStatusText } from "./unitStatusCodes";

export type UnitStatusTarget = { intakeId: string; unitId: string; studentId: string; code: string; name: string; current: string | null;
  manual: boolean; plannedStart: string | null; plannedEnd: string | null };

export default function UnitStatusDrawer({ target, initialCode, datesAsked = false, onClose, onSaved }: { target: UnitStatusTarget;
  initialCode?: string; datesAsked?: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const { codes } = useAvetmissCodes();
  const [code, setCode] = useState(initialCode ?? target.current ?? "");
  const [needDates, setNeedDates] = useState(datesAsked);
  const today = melbourneToday();
  // the planned dates, never after today (an activity can't be reported ahead of time), and the end never before the start
  const capped = (d: string | null) => (d ? (d > today ? today : d) : "");
  const [start, setStart] = useState(capped(target.plannedStart));
  const [end, setEnd] = useState(() => { const s0 = capped(target.plannedStart), e0 = capped(target.plannedEnd); return e0 && s0 && e0 < s0 ? s0 : e0; });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const options = avetmissOptions(codes, "outcome", target.current);
  const continuing = code === "70";
  // UNIT-STATUS-BY-STAGE: only the statuses that fit the unit's stage can be picked; the others are greyed out with the reason
  const stage = unitStageOf(target.plannedStart, target.plannedEnd, today);
  const blocked = (c: string) => unitStatusBlocked(c, stage, target.plannedStart, target.plannedEnd);
  const optionText = (c: string, label: string) => { const why = c === (target.current ?? "") ? null : blocked(c); return why ? `${unitStatusText(c, label)} — ${why}` : unitStatusText(c, label); };

  const save = async (auto = false) => {
    setBusy(true); setError("");
    const row: Record<string, string> = { intakeId: target.intakeId, unitId: target.unitId, studentId: target.studentId, outcome: code };
    if (needDates && !auto) { row.actualStart = start; if (!continuing) row.actualEnd = end; }
    const { error: e } = auto
      ? await supabase.rpc("unit_status_back_to_auto", { p_intake: target.intakeId, p_unit: target.unitId, p_student: target.studentId })
      : await supabase.rpc("avetmiss_unit_results_save", { p_rows: [row] });
    setBusy(false);
    if (e) {
      if (!auto && !needDates && asksForDates(e.message)) { setNeedDates(true); return; }
      setError(e.message); return;
    }
    const label = options.find((c) => c.code === code)?.label;
    onSaved(auto ? `${target.code} is back to automatic` : code ? `${target.code} is now ${label ? unitStatusText(code, label) : code}` : `${target.code} has no status now`);
  };
  const datesMissing = needDates && (!start || (!continuing && !end));

  return <Drawer title={`Status of ${target.code}`} width="narrow" onClose={() => { if (!busy) onClose(); }} testId="unit-status-drawer">
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-sm text-foreground-600">{target.name}{target.plannedStart ? <> · planned {dayShort(target.plannedStart)} – {dayShort(target.plannedEnd)}</> : null}</p>
      <p className="inline-flex items-center gap-1.5 rounded-full bg-background-100 px-2.5 py-1 text-xs font-semibold text-foreground-700" data-testid="unit-status-stage">
        <i className="ri-time-line" aria-hidden="true" />{unitStageText(stage, target.plannedStart, target.plannedEnd)}{stage ? " · statuses that don't fit yet are greyed out" : ""}</p>
      <label className="block text-sm font-medium">Status
        <select className={`${field} mt-1`} value={code} onChange={(e) => setCode(e.target.value)} data-testid="unit-status-code">
          <option value="">No status yet</option>
          {options.filter((c) => c.is_active).map((c) => <option key={c.code} value={c.code} disabled={c.code !== (target.current ?? "") && !!blocked(c.code)}>{optionText(c.code, c.label)}</option>)}
          {options.some((c) => !c.is_active) ? <optgroup label="Deprecated">
            {options.filter((c) => !c.is_active).map((c) => <option key={c.code} value={c.code} disabled={c.code !== (target.current ?? "") && !!blocked(c.code)}>{optionText(c.code, c.label)}</option>)}</optgroup> : null}
        </select></label>
      {needDates ? <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="unit-status-dates">
        <p className="text-sm text-amber-900">This unit has no activity dates yet, and NCVER needs them for this status. Check the dates the student studied it, then save.</p>
        <label className="block text-sm font-medium">Activity start date
          <input type="date" className={`${field} mt-1`} value={start} max={today} onChange={(e) => setStart(e.target.value)} data-testid="unit-status-start" /></label>
        {continuing ? <p className="text-xs text-foreground-600">Continuing (70) has no end date yet.</p>
          : <label className="block text-sm font-medium">Activity end date
            <input type="date" className={`${field} mt-1`} value={end} min={start || undefined} max={today} onChange={(e) => setEnd(e.target.value)} data-testid="unit-status-end" /></label>}
      </div> : null}
      {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="unit-status-error">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {target.manual ? <button type="button" className={btnGhost} disabled={busy} onClick={() => void save(true)} data-testid="unit-status-auto">↺ Back to automatic</button> : <span />}
        <div className="flex gap-2">
          <button type="button" className={btnGhost} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={btnPrimary} disabled={busy || datesMissing || (code === (target.current ?? "") && !needDates) || (code !== (target.current ?? "") && !!blocked(code))}
            title={code !== (target.current ?? "") && blocked(code) ? `Not now: ${blocked(code)}` : datesMissing ? "Fill in the activity dates first" : undefined} data-testid="unit-status-save">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </form>
  </Drawer>;
}
