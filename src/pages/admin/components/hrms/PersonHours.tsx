// PAYROLL-ONE-PLACE (owner 2026-12-29): one person's hours of a pay period with their punches and the correction of a punch, used on Approve hours and on Payroll step 1.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; the figures, the checks and who may decide come from the database; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import ReasonBox, { NeedsButton } from "@/components/ui/ReasonBox";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { correctTime, employeePunches, periodTimesheets, type EmployeePunches, type PeriodTimesheets, type PunchKind, type TimesheetRow } from "@/lib/hrmsApi";
import { useDataChanged } from "@/lib/liveData";
import { PUNCH_LABEL, instantToZoned, tzAbbrev, zonedToInstant } from "@/lib/hrTime";
import { reasonMissing } from "@/lib/reason";
import TimesheetDrawer from "./TimesheetDrawer";

const KINDS: (PunchKind | "void")[] = ["punch_in", "break_start", "break_end", "punch_out", "void"];

export default function PersonHours({ row, period, timezone, review, employeePath, onClose, onSaved, onCorrected }: {
  row: TimesheetRow; period: PeriodTimesheets["period"]; timezone: string; review?: { left: number; onNext: () => void }; employeePath?: string;
  onClose: () => void; onSaved: (text: string, approved: boolean) => void | Promise<void>; onCorrected: () => void | Promise<void>;
}) {
  const [punches, setPunches] = useState<{ id: string; data: EmployeePunches } | null>(null), [punchesError, setPunchesError] = useState(""), [busy, setBusy] = useState(false);
  const [correction, setCorrection] = useState<{ profileId: string; supersedes: string | null; kind: PunchKind | "void"; at: string; reason: string } | null>(null), [dialogError, setDialogError] = useState("");
  const from = period.startDate, to = period.endDate, id = row.profileId;
  const loadPunches = useCallback(async () => {
    setPunchesError("");
    try { setPunches({ id, data: await employeePunches(id, from, to) }); }
    catch (e) { setPunchesError(e instanceof Error ? e.message : "The punches could not be loaded."); }
  }, [id, from, to]);
  const hoursKey = `${row.countedHours}|${row.problems.join()}`; // read again when the person or their hours change
  useEffect(() => { if (hoursKey) void loadPunches(); }, [hoursKey, loadPunches]);
  const saveCorrection = async () => {
    if (!correction) return;
    setBusy(true); setDialogError("");
    try {
      await correctTime(correction.profileId, correction.supersedes, correction.kind, correction.kind === "void" ? null : zonedToInstant(correction.at, timezone), correction.reason);
      setCorrection(null); await onCorrected(); await loadPunches();
    } catch (e) { setDialogError(e instanceof Error ? e.message : "The correction could not be saved."); }
    finally { setBusy(false); }
  };
  return <><TimesheetDrawer row={row} period={period} timezone={timezone} punches={punches?.id === id ? punches.data : null} punchesError={punchesError} onRetryPunches={() => void loadPunches()} employeePath={employeePath} review={review} onClose={onClose} onSaved={onSaved}
    onCorrect={(supersedes, kind, at) => { setDialogError(""); setCorrection({ profileId: id, supersedes, kind, at: at ? instantToZoned(at, timezone) : instantToZoned(new Date(), timezone), reason: "" }); }} />
    <Modal open={correction !== null} title={correction?.supersedes ? (correction.kind === "void" ? "Remove a punch" : "Correct a punch") : "Add a punch"} onClose={() => setCorrection(null)}
      footer={<><Button variant="outline" onClick={() => setCorrection(null)}>Cancel</Button><NeedsButton missing={[correction && correction.kind !== "void" && !correction.at ? "the time" : "", reasonMissing(correction?.reason ?? "")]} disabled={busy} onClick={() => void saveCorrection()} data-testid="correction-save">{correction?.kind === "void" ? "Remove" : "Save"}</NeedsButton></>}>
      {correction ? <div className="space-y-3" data-testid="correction-dialog">
        <Field label="Punch"><Select value={correction.kind} onChange={(e) => setCorrection({ ...correction, kind: e.target.value as PunchKind | "void" })} data-testid="correction-kind">
          {KINDS.filter((k) => k !== "void" || correction.supersedes).map((k) => <option key={k} value={k}>{k === "void" ? "Remove" : PUNCH_LABEL[k]}</option>)}
        </Select></Field>
        {correction.kind !== "void" ? <Field label={`Time (${tzAbbrev(correction.at ? zonedToInstant(correction.at, timezone) : new Date(), timezone)})`}>
          <TextInput type="datetime-local" value={correction.at} onChange={(e) => setCorrection({ ...correction, at: e.target.value })} data-testid="correction-at" />
        </Field> : <p className="text-sm text-foreground-700">The punch no longer counts. It stays in the history.</p>}
        <ReasonBox rows={2} value={correction.reason} onChange={(reason) => setCorrection({ ...correction, reason })} testId="correction-reason" />
        {dialogError ? <p role="alert" className={ALERT} data-testid="correction-error">{dialogError}</p> : null}
      </div> : null}
    </Modal></>;
}

/** The same drawer where only the person and the period are known. */
export function PersonHoursById({ periodId, profileId, employeePath, onClose, onSaved }: { periodId: string; profileId: string; employeePath?: string; onClose: () => void; onSaved: (text: string) => void }) {
  const [data, setData] = useState<PeriodTimesheets | null>(null), [error, setError] = useState("");
  const load = useCallback(async () => { try { setData(await periodTimesheets(periodId)); setError(""); } catch (e) { setError(e instanceof Error ? e.message : "The hours could not be loaded."); } }, [periodId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const row = data?.employees.find((r) => r.profileId === profileId);
  if (!data || !row) return error || data ? <Modal open title="Hours" onClose={onClose}><p role="alert" className={ALERT}>{error || "Their hours are not in this pay period any more."}</p></Modal> : null;
  return <PersonHours row={row} period={data.period} timezone={data.timezone} employeePath={employeePath} onClose={onClose} onSaved={async (text, approved) => { onSaved(text); await load(); if (approved) onClose(); }} onCorrected={async () => { onSaved("Correction saved."); await load(); }} />;
}
