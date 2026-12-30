// UNIT-STATUS-WITH-DATES (owner 2026-12-17: "allow me to change status of unit with student which is not working check why it's not
// changing"). Why it did not change: avetmiss_unit_results_save sent the status code only, and for a unit with no activity dates yet the
// database (lms_unit_students_avetmiss, AVETMISS NAT00120) refuses it with "AVETMISS details missing: activity start date, activity end date";
// the message showed at the top of the unit table and the drop-down snapped back. This drawer saves the status first as it is (a unit that
// already has its dates keeps them); when the database asks for the dates, it shows them, filled with the unit's planned dates, for the
// admin to check and save again. The database still checks every code, date and detail and its message is shown as it is.
// rule-policy: technical unit-status-with-dates 2026-12-17 owner (UNIT-STATUS-WITH-DATES): the status and the dates the database asks for; no configurable value.
// PRIOR-UNITS (owner 2026-12-18): Credit transfer (60), RPL granted (51) and RPL not granted (52) need a proof file (transcript, statement of
// attainment or RPL assessment) and take a note; the file goes to the private bucket through unit-content-upload and its path onto the result.
// rule-policy: technical prior-units 2026-12-18 owner (PRIOR-UNITS): proof upload and note; the database refuses 51 / 52 / 60 without proof; no configurable value.
// WHERE-COMPLETED (owner 2026-12-18: "Need to ask user is it completed inside rto if yes current flow is fine if not them upload proof not
// need for date in that case"): the drawer first asks whether the unit was completed at Skyline. Yes: the status and its activity dates as
// before. No: Credit transfer or RPL granted only (a unit finished elsewhere is not reported as Competent), the proof file, no date boxes;
// the activity start and end dates are the day it is recorded (as PRIOR-UNITS-PROOF-ONLY). The database checks every rule as before.
// rule-policy: technical where-completed 2026-12-18 owner (WHERE-COMPLETED): inside the RTO keeps the dates; outside needs proof and uses the recording day; no configurable value.
import { brandText } from "@/lib/brandText";
import { useEffect, useState } from "react";
import { sendOutcomeEvidence } from "@/pages/admin/lms/unitFileUpload";
import { ProofLink } from "@/pages/admin/components/priorUnits/PriorUnitsStep";
import { PROOF_ACCEPT, proofName } from "@/pages/admin/components/priorUnits/priorUnits";
import Drawer from "@/components/ui/Drawer";
import { supabase } from "@/pages/admin/lib/supabase";
import { avetmissOptions, useAvetmissCodes } from "@/lib/avetmissCodes";
import { btnGhost, btnPrimary, dayShort, field, melbourneToday } from "./batchUtil";
import { asksForDates, asksForLocation, unitStageOf, unitStageText, unitStatusText } from "./unitStatusCodes";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

export type UnitStatusTarget = { intakeId: string; unitId: string; studentId: string; code: string; name: string; current: string | null;
  manual: boolean; plannedStart: string | null; plannedEnd: string | null; proof?: string | null; proofNote?: string | null };

const PROOF_CODES = new Set(["51", "52", "60"]);

export default function UnitStatusDrawer({ target, initialCode, datesAsked = false, onClose, onSaved }: { target: UnitStatusTarget;
  initialCode?: string; datesAsked?: boolean; onClose: () => void; onSaved: (message: string) => void }) {
  const { codes } = useAvetmissCodes();
  const [code, setCode] = useState(initialCode ?? target.current ?? "");
  const [needDates, setNeedDates] = useState(datesAsked);
  const [where, setWhere] = useState<"" | "here" | "outside">(target.current === "60" || target.current === "51" ? "outside" : target.current ? "here" : "");
  const outside = where === "outside";
  const today = melbourneToday();
  // the planned dates, never after today (an activity can't be reported ahead of time), and the end never before the start
  const capped = (d: string | null) => (d ? (d > today ? today : d) : "");
  const [start, setStart] = useState(capped(target.plannedStart));
  const [end, setEnd] = useState(() => { const s0 = capped(target.plannedStart), e0 = capped(target.plannedEnd); return e0 && s0 && e0 < s0 ? s0 : e0; });
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [proof, setProof] = useState("");
  const [note, setNote] = useState(target.proofNote ?? "");
  const [uploading, setUploading] = useState(false);
  // UNIT-STATUS-NO-CLASS (owner 2026-12-18): a unit without a class has no delivery location yet; the database asks for it (NAT00120), the drawer offers the locations
  const [needLocation, setNeedLocation] = useState(false);
  const [locationId, setLocationId] = useState("");
  const [locations, setLocations] = useState<{ id: string; name: string }[] | null>(null);
  useEffect(() => {
    if (!needLocation || locations) return;
    void supabase.from("locations").select("id, name").eq("is_active", true).order("sort").order("name")
      .then(({ data }) => setLocations((data ?? []) as { id: string; name: string }[]));
  }, [needLocation, locations]);
  const asksProof = PROOF_CODES.has(code) || outside;
  const proofMissing = asksProof && code !== (target.current ?? "") && !proof && !target.proof;
  const upload = async (file: File) => {
    setUploading(true); setError("");
    try { setProof(await sendOutcomeEvidence(target.unitId, target.studentId, file)); } catch (e) { setError(e instanceof Error ? e.message : "The file could not be stored."); }
    setUploading(false);
  };
  // rule-policy: technical where-completed 2026-12-18 owner (WHERE-COMPLETED): outside the RTO only Credit transfer (60) or RPL granted (51); no configurable value.
  const options = avetmissOptions(codes, "outcome", target.current).filter((c) => !outside || c.code === "60" || c.code === "51");
  const continuing = code === "70";
  // UNIT-STATUS-ANY (owner 2026-12-17: "open all status ... credit transfer or imported student"): every status at any stage; the stage is shown for information
  const stage = unitStageOf(target.plannedStart, target.plannedEnd, today);

  const save = async (auto = false) => {
    setBusy(true); setError("");
    const row: Record<string, string> = { intakeId: target.intakeId, unitId: target.unitId, studentId: target.studentId, outcome: code };
    if (!auto && outside && code !== (target.current ?? "")) { row.actualStart = today; row.actualEnd = today; } // a result kept as it is keeps its dates
    else if (needDates && !auto) { row.actualStart = start; if (!continuing) row.actualEnd = end; }
    if (!auto && proof) row.evidencePath = proof;
    if (!auto && needLocation && locationId) row.locationId = locationId;
    if (!auto && (asksProof || target.proofNote) && note.trim() !== (target.proofNote ?? "")) row.evidenceNote = note.trim();
    const { error: e } = auto
      ? await supabase.rpc("unit_status_back_to_auto", { p_intake: target.intakeId, p_unit: target.unitId, p_student: target.studentId })
      : await supabase.rpc("avetmiss_unit_results_save", { p_rows: [row] });
    setBusy(false);
    if (e) {
      if (!auto && !outside && !needDates && asksForDates(e.message)) { setNeedDates(true); return; }
      if (!auto && !needLocation && asksForLocation(e.message)) { setNeedLocation(true); return; }
      setError(e.message); return;
    }
    const label = options.find((c) => c.code === code)?.label;
    onSaved(auto ? `${target.code} is back to automatic` : code ? `${target.code} is now ${label ? unitStatusText(code, label) : code}` : `${target.code} has no status now`);
  };
  const datesMissing = !outside && needDates && (!start || (!continuing && !end));
  const whereMissing = !!code && code !== (target.current ?? "") && !where;
  const locationMissing = needLocation && !locationId;

  return <Drawer title={`Status of ${target.code}`} width="narrow" onClose={() => { if (!busy) onClose(); }} testId="unit-status-drawer">
    <form className="space-y-4" onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <p className="text-sm text-foreground-600">{target.name}{target.plannedStart ? <> · planned {dayShort(target.plannedStart)} – {dayShort(target.plannedEnd)}</> : null}</p>
      <p className="inline-flex items-center gap-1.5 rounded-full bg-background-100 px-2.5 py-1 text-xs font-semibold text-foreground-700" data-testid="unit-status-stage">
        <i className="ri-time-line" aria-hidden="true" />{unitStageText(stage, target.plannedStart, target.plannedEnd)}</p>
      {/* // rule-policy: technical where-completed 2026-12-18 owner (WHERE-COMPLETED): the question asked before the status; display only, no configurable value. */}
      <fieldset className="space-y-1.5" data-testid="unit-status-where">
        <legend className="text-sm font-medium">{brandText("Was this unit completed at Skyline?")}</legend>
        <div className="flex flex-wrap gap-2">
          {([["here", brandText("Yes, completed at Skyline")], ["outside", "No, completed elsewhere"]] as const).map(([v, label]) =>
            <label key={v} className={`flex cursor-pointer items-center gap-2 rounded-lg border px-3 py-1.5 text-sm ${where === v ? "border-primary-500 bg-primary-50 font-semibold text-primary-900" : "border-background-300 bg-white"}`}>
              <input type="radio" name="unit-where" className="h-4 w-4" checked={where === v} disabled={busy}
                /* // rule-policy: technical where-completed 2026-12-18 owner (WHERE-COMPLETED): display only, no configurable value. */
                onChange={() => { setWhere(v); if (v === "outside" && code !== "60" && code !== "51") setCode("60"); }} data-testid={`unit-status-where-${v}`} />{label}</label>)}
        </div>
        {/* // rule-policy: technical where-completed 2026-12-18 owner (WHERE-COMPLETED): display only, no configurable value. */}
        {outside ? <p className="text-xs text-foreground-600" data-testid="unit-status-outside-note">Credit transfer or RPL granted, with the proof file. No dates needed: today ({dayShort(today)}) is recorded as the activity dates.</p> : null}
      </fieldset>
      <label className="block text-sm font-medium">Status
        <SearchableSelect className={`${field} mt-1`} value={code} onChange={(e) => setCode(e.target.value)} data-testid="unit-status-code">
          <option value="">No status yet</option>
          {options.filter((c) => c.is_active).map((c) => <option key={c.code} value={c.code}>{unitStatusText(c.code, c.label)}</option>)}
          {options.some((c) => !c.is_active) ? <optgroup label="Deprecated">
            {options.filter((c) => !c.is_active).map((c) => <option key={c.code} value={c.code}>{unitStatusText(c.code, c.label)}</option>)}</optgroup> : null}
        </SearchableSelect></label>
      {/* // rule-policy: technical where-completed 2026-12-18 owner (WHERE-COMPLETED): display only, no configurable value. */}
      {needDates && !outside ? <div className="space-y-3 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="unit-status-dates">
        <p className="text-sm text-amber-900">This unit has no activity dates yet, and NCVER needs them for this status. Check the dates the student studied it, then save.</p>
        <label className="block text-sm font-medium">Activity start date
          <DatePicker type="date" className={`${field} mt-1`} value={start} max={today} onChange={(e) => setStart(e.target.value)} data-testid="unit-status-start" /></label>
        {continuing ? <p className="text-xs text-foreground-600">Continuing (70) has no end date yet.</p>
          : <label className="block text-sm font-medium">Activity end date
            <DatePicker type="date" className={`${field} mt-1`} value={end} min={start || undefined} max={today} onChange={(e) => setEnd(e.target.value)} data-testid="unit-status-end" /></label>}
      </div> : null}
      {/* // rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): the delivery location asked when no class gives one; display only, no configurable value. */}
      {needLocation ? <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50/60 p-3" data-testid="unit-status-location">
        <p className="text-sm text-amber-900">This unit has no class yet, so it has no delivery location. Pick where the student studied it (NCVER needs it for this status), then save.</p>
        <label className="block text-sm font-medium">Delivery location
          {/* // rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): the delivery location asked when no class gives one; display only, no configurable value. */}
          <select className={`${field} mt-1`} value={locationId} onChange={(e) => setLocationId(e.target.value)} disabled={!locations} data-testid="unit-status-location-pick">
            <option value="">{locations ? "Select the location" : "Loading locations…"}</option>
            {(locations ?? []).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
          </select></label>
      </div> : null}
      {asksProof || target.proof ? <div className="space-y-2 rounded-xl border border-background-200 bg-white p-3" data-testid="unit-status-proof">
        <p className="text-sm font-medium">Proof{asksProof ? <span className="font-normal text-foreground-600"> · a transcript, statement of attainment or RPL assessment</span> : null}</p>
        <div className="flex flex-wrap items-center gap-2 text-sm">
          {proof ? <span className="text-xs text-foreground-700">{proofName(proof)}</span> : target.proof ? <ProofLink path={target.proof} label={proofName(target.proof)} /> : null}
          {proof ? <ProofLink path={proof} label="View" /> : null}
          <label className={`${btnGhost} cursor-pointer`}>{uploading ? "Uploading…" : proof || target.proof ? "Replace file" : "Upload file"}
            <input type="file" className="sr-only" accept={PROOF_ACCEPT} disabled={uploading || busy} onChange={(e) => { const f = e.target.files?.[0]; e.target.value = ""; if (f) void upload(f); }} data-testid="unit-status-proof-file" /></label>
          {proofMissing ? <span className="text-xs text-amber-800">Needed for this status</span> : null}
        </div>
        <label className="block text-xs font-medium">Note
          <input className={`${field} mt-1`} value={note} maxLength={1000} placeholder="What the credit transfer / RPL is based on" onChange={(e) => setNote(e.target.value)} data-testid="unit-status-proof-note" /></label>
      </div> : null}
      {error ? <p role="alert" className="rounded-xl border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="unit-status-error">{error}</p> : null}
      <div className="flex flex-wrap items-center justify-between gap-2">
        {target.manual ? <button type="button" className={btnGhost} disabled={busy} onClick={() => void save(true)} data-testid="unit-status-auto">↺ Back to automatic</button> : <span />}
        <div className="flex gap-2">
          <button type="button" className={btnGhost} disabled={busy} onClick={onClose}>Cancel</button>
          <button type="submit" className={btnPrimary} disabled={busy || uploading || whereMissing || datesMissing || locationMissing || proofMissing || (code === (target.current ?? "") && !needDates && !proof && note.trim() === (target.proofNote ?? ""))} /* // rule-policy: technical unit-status-no-class 2026-12-18 owner (UNIT-STATUS-NO-CLASS): why Save waits; display only, no configurable value. */
            title={whereMissing ? brandText("Answer whether the unit was completed at Skyline first") : datesMissing ? "Fill in the activity dates first" : locationMissing ? "Pick the delivery location first" : proofMissing ? "Upload the proof file first" : undefined} data-testid="unit-status-save">{busy ? "Saving…" : "Save"}</button>
        </div>
      </div>
    </form>
  </Drawer>;
}
