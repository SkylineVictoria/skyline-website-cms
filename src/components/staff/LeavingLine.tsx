// HR-JOB-FORM-TIDY (owner 2026-12-30): “Leaving 15 Jan 2027” with “Change date” and “Keep active”, the same on the employee page, in the Employees list and on Users & Permissions.
// rule-policy: technical hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): screen only; the last working day and what happens on it are decided in the database (fixedRules.ts); no configurable value.
import { useState } from "react";
import DeactivateStaff from "@/components/staff/DeactivateStaff";
import { leavingText, type Leaving } from "@/lib/leaving";
import { adminKeepActive } from "@/lib/staffApi";

const ACT = "cursor-pointer whitespace-nowrap font-semibold text-primary-700 hover:underline disabled:opacity-50";
export default function LeavingLine({ id, name, isTrainer, leaving, onDone, onError, className = "" }: { id: string; name: string; isTrainer?: boolean; leaving: Leaving; onDone: (message: string) => void; onError: (message: string) => void; className?: string }) {
  const [changing, setChanging] = useState(false), [busy, setBusy] = useState(false);
  const keep = async () => { setBusy(true); try { await adminKeepActive(id); onDone(`${name} stays active. The last working day was removed.`); } catch (e) { onError(e instanceof Error ? e.message : "That could not be done."); } finally { setBusy(false); } };
  return <div className={`text-xs ${className}`} data-testid={`leaving-${id}`}>
    <p className="flex flex-wrap items-center gap-x-3 gap-y-0.5"><span className="font-semibold text-foreground-950">{leavingText(leaving)}</span>
      {leaving.done ? null : <><button type="button" className={ACT} disabled={busy} onClick={() => setChanging(true)} data-testid={`leaving-change-${id}`}>Change date</button><button type="button" className={ACT} disabled={busy} onClick={() => void keep()} data-testid={`leaving-keep-${id}`}>Keep active</button></>}</p>
    {leaving.problem && !leaving.done ? <p role="alert" className="mt-0.5 break-words font-medium text-primary-700" data-testid={`leaving-problem-${id}`}>Still active after the last day: {leaving.problem}</p> : null}
    {changing ? <DeactivateStaff id={id} name={name} isTrainer={isTrainer} onClose={() => setChanging(false)} onDone={(m) => { setChanging(false); onDone(m); }} /> : null}</div>;
}
