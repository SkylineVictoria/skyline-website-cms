// HR-CASUAL-LEAVE (owner 2026-12-30): the job type of somebody who works here: the box to choose it, "Job type needed", and the Job part of an employee as a drawer over the current screen.
// rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE): screen only; who needs a job type and which can be chosen is decided in the database (fixedRules.ts, hrms.employment_types); no configurable value.
import { useCallback, useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT, LINK, Message } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { getEmployee, type EmployeeDetail } from "@/lib/employeesApi";
import { EMPLOYMENT_TYPE_LABEL, STAFF_EMPLOYMENT_TYPES } from "@/lib/jobs";
import { useDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { adminListStaff } from "@/lib/staffApi";
import { Field, Select } from "@/pages/admin/components/ui";
import { JobPart } from "./EmploymentDialog";

export const JOB_TYPE_NEEDED = "Job type needed";
/** The box to choose a job type for somebody who is added as Active or made active. */
export function JobTypeField({ value, onChange, disabled, problem, testId }: { value: string; onChange: (type: string) => void; disabled?: boolean; problem?: string; testId: string }) {
  return <div><Field label="Job type" required><Select value={value} disabled={disabled} onChange={(e) => onChange(e.target.value)} aria-invalid={Boolean(problem)} data-testid={testId}>
    <option value="">Choose…</option>{STAFF_EMPLOYMENT_TYPES.map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t]}</option>)}</Select></Field>
    {problem ? <p role="alert" className="mt-1 text-xs text-foreground-950">{problem}</p> : null}</div>;
}

/** The Job part of an employee (title, job type, location, manager, start date) over the current screen. */
export function JobDrawer({ profileId, onClose, onDone }: { profileId: string; onClose: () => void; onDone: (text: string) => void }) {
  const [employee, setEmployee] = useState<EmployeeDetail | null>(null), [error, setError] = useState("");
  useEffect(() => { let live = true; getEmployee(profileId).then((e) => { if (live) setEmployee(e); }, (e: unknown) => { if (live) setError(e instanceof Error ? e.message : "The job could not be loaded."); }); return () => { live = false; }; }, [profileId]);
  return <Modal open width="max-w-2xl" title={employee ? `Job: ${showName(`${employee.firstName} ${employee.lastName}`)}` : "Job"} onClose={onClose}>
    <div data-testid="job-drawer">{error ? <p role="alert" className={ALERT}>{error}</p> : employee ? <JobPart employee={employee} onClose={onClose} onDone={onDone} /> : <LoadingState variant="panel" rows={4} label="Loading the job" />}</div></Modal>;
}

/** Before a pay period is locked: active staff without a job type, each opening their Job part. It stops nothing. */
export function JobTypesNeeded({ people, onDone, className = "" }: { /** Left out: every active person. */ people?: { profileId: string; name: string }[]; onDone?: (text: string) => void; className?: string }) {
  const [found, setFound] = useState<{ profileId: string; name: string }[]>([]), [open, setOpen] = useState(""), ask = !people;
  const load = useCallback(async () => {
    if (ask) try { setFound((await adminListStaff(["active"], "", 200)).rows.filter((r) => !r.employmentType).map((r) => ({ profileId: r.id, name: r.name || r.email }))); } catch { /* a warning only: the page works without it */ }
  }, [ask]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const list = [...(people ?? found)].sort((a, b) => a.name.localeCompare(b.name));
  return <>{list.length ? <div className={className}><Message title={`${JOB_TYPE_NEEDED}: ${list.length} ${list.length === 1 ? "person" : "people"}.`} testId="job-types-needed">Choose it before the period is locked. Casual staff build up no paid annual or personal leave; without a job type both build up. It stops nobody's pay.
    <span className="mt-1 flex flex-wrap gap-x-4 gap-y-1">{list.map((p) => <button key={p.profileId} type="button" className={LINK} onClick={() => setOpen(p.profileId)} data-testid={`job-type-set-${p.profileId}`}>{showName(p.name)}</button>)}</span></Message></div> : null}
    {open ? <JobDrawer profileId={open} onClose={() => setOpen("")} onDone={(text) => { setOpen(""); onDone?.(text); void load(); }} /> : null}</>;
}
