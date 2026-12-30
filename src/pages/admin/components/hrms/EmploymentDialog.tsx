import { useEffect, useState } from "react";
import { fmtDate } from "@/lib/hrTime";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import { Link } from "react-router-dom";
import { Button, Field, Select } from "@/pages/admin/components/ui";
import { ruleBool } from "@/lib/businessRules";
import { EMPLOYMENT_TYPE_LABEL, OFFER_EMPLOYMENT_TYPES, STAFF_EMPLOYMENT_TYPES, typeOptions } from "@/lib/jobs";
import { adminSaveEmployment, type StaffDetail, type StaffEmployment, type StaffEmploymentForm } from "@/lib/staffApi";
import { listLocations, type HrLocation } from "@/lib/hrmsApi";
import type { EmployeeDetail } from "@/lib/employeesApi";
import { STAFF_LOCATIONS_PATH } from "@/pages/admin/lib/staffRoutes";
import { DepartmentPick, ManagerPick, TitlePick } from "./JobPicks";
import { usePayrollForm } from "./usePayrollForm";

/**
 * The employment fields of hr.employment (HR-02j; 2026-11-11: the work location is picked from HRMS > Locations and the job type is
 * Full time, Part time or Contract, and Casual for people who work here already). The manager is an active employee (searched by name or email); the department is one of HR settings and fills in the work location of its division (HR-JOB-FORM-TIDY); the joining date is set with the pay
 * details, and for active people on the Payroll form with a reason (PAYROLL-ONE-PLACE). Used on the onboarding page and on Staff > Employees for active people.
 */
interface Props { profileId: string; /** They work here already: the start date is on their employee page and their pay under Pay. */ active?: boolean; employment: StaffEmployment | null; onClose: () => void; onSaved: (detail: StaffDetail) => void }
export default function EmploymentDialog(props: Props) {
  const v = useEmployment(props);
  return <Modal closable={!v.busy} open title="Employment details" onClose={() => { if (!v.busy) props.onClose(); }} footer={v.footer}>{v.body}</Modal>;
}
/** The same boxes inside the Job card of an employee (HR-SCREENS-COMPACT). */
export function EmploymentPart(props: Props) {
  const v = useEmployment(props, true);
  return <div>{v.body}<div className="mt-4 flex flex-wrap justify-end gap-2">{v.footer}</div></div>;
}
/** `rest`: without the job title, for the Job section of an employee, where the title and the start date are saved with them (HR-PEOPLE-CLEAR). */
function useEmployment({ profileId, employment, active = false, onClose, onSaved }: Props, small = false, rest = false) {
  const [form, setForm] = useState<StaffEmploymentForm>({
    departmentId: employment?.departmentId ?? "", jobTitle: employment?.jobTitle ?? "",
    employmentType: employment?.employmentType ?? "", managerId: employment?.managerId ?? "", locationId: employment?.locationId ?? "",
  });
  const [locations, setLocations] = useState<HrLocation[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false), [asked, setAsked] = useState(false), [filled, setFilled] = useState("");
  const patch = (p: Partial<StaffEmploymentForm>) => setForm((f) => ({ ...f, ...p }));

  useEffect(() => {
    let live = true;
    listLocations().then((rows) => { if (live) setLocations(rows); }, () => { if (live) setLocations([]); });
    return () => { live = false; };
  }, []);

  // rule-policy: technical hr-job-form-tidy 2026-12-30 owner (HR-JOB-FORM-TIDY): said under the box before anything is sent; the database refuses a Job form without a department.
  const problem = form.departmentId ? "" : "Choose their department.";
  const save = async () => {
    setAsked(true); if (problem) return;
    setBusy(true); setError("");
    try {
      onSaved(await adminSaveEmployment(profileId, form));
    }
    catch (e) { setError(e instanceof Error ? e.message : "The employment details could not be saved."); }
    finally { setBusy(false); }
  };
  const choices = (locations ?? []).filter((l) => l.isActive || l.id === form.locationId);
  // HR-CASUAL-LEAVE: there is no Casual offer letter, so somebody still being onboarded cannot be casual; a saved job type is changed, not taken away.
  // rule-policy: technical hr-casual-leave 2026-12-30 owner (HR-CASUAL-LEAVE): the choices only; the database checks them.
  const kinds: readonly string[] = active || rest ? STAFF_EMPLOYMENT_TYPES : OFFER_EMPLOYMENT_TYPES, had = employment?.employmentType ?? "";
  const turn = had && had !== form.employmentType && ruleBool("hrms.casual_no_paid_leave", true) ? (form.employmentType === "casual" ? "From today they build up no paid annual or personal leave, and compassionate and community service leave is unpaid. What is built up stays." : had === "casual" ? "From today they build up paid annual and personal leave, and compassionate and community service leave is paid." : "") : "";
  const size = small ? "sm" as const : "md" as const;
  const footer = <><Button variant="outline" size={size} disabled={busy} onClick={onClose}>Cancel</Button><Button size={size} disabled={busy} onClick={() => void save()} data-testid="staff-employment-save">{busy ? "Saving…" : "Save"}</Button></>;
  const body = (
      <div className="space-y-3" data-testid="staff-employment-dialog">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {rest ? null : <TitlePick value={form.jobTitle} onChange={(jobTitle) => patch({ jobTitle })} disabled={busy} testId="staff-employment-title" />}
          <DepartmentPick value={form.departmentId} hint={employment?.departmentId ? undefined : employment?.department} disabled={busy} problem={asked ? problem : undefined} testId="staff-employment-department"
            onChange={(d) => { patch({ departmentId: d.id, ...(d.locationId ? { locationId: d.locationId } : {}) }); setFilled(d.locationId ? d.division : ""); }} />
          <Field label="Job type" hint={turn || undefined}><Select value={form.employmentType} onChange={(e) => patch({ employmentType: e.target.value as StaffEmploymentForm["employmentType"] })} data-testid="staff-employment-type">
            {had ? null : <option value="">{active ? "Choose…" : "Not set"}</option>}{typeOptions(kinds, had).map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t as keyof typeof EMPLOYMENT_TYPE_LABEL] ?? t}</option>)}
          </Select></Field>
          <Field label="Work location" hint={locations && locations.length === 0 ? "No locations yet: add one under HR › Locations." : filled ? `Filled in from ${filled}. You can change it.` : undefined}>
            <Select value={form.locationId} onChange={(e) => { patch({ locationId: e.target.value }); setFilled(""); }} data-testid="staff-employment-location">
              <option value="">Not set</option>
              {choices.map((l) => <option key={l.id} value={l.id}>{l.name}{l.isActive ? "" : " (inactive)"}</option>)}
            </Select>
          </Field>
          <ManagerPick profileId={profileId} value={form.managerId} name={employment?.managerId === form.managerId ? employment.managerName : undefined} email={employment?.managerId === form.managerId ? employment.managerEmail : undefined} onChange={(managerId) => patch({ managerId })} disabled={busy} testId="staff-employment-manager" />
        </div>
        {rest ? null : <p className="text-xs text-foreground-600">
          Locations are managed under <Link to={STAFF_LOCATIONS_PATH} className="font-semibold text-foreground-950 hover:underline">HR › Locations</Link>. {active ? "The start date is on their employee page, under Details, and their pay is under Pay." : <>The pay type (fortnightly or monthly) is the pay schedule chosen in the pay details. The start date comes from the pay details and is confirmed at activation{employment?.joiningDate ? ` (${fmtDate(employment.joiningDate)})` : ""}.</>}
        </p>}
        {error ? <p role="alert" className={ALERT} data-testid="staff-employment-error">{error}</p> : null}
      </div>
  );
  return { body, footer, busy, check: () => { setAsked(true); return problem; }, saveWith: (jobTitle: string) => adminSaveEmployment(profileId, { ...form, jobTitle }) };
}

/** The whole job in one form with one Save: the title and the start date (with its reason, and sent to Xero when they are paid there) and the rest of the job. */
export function JobPart({ employee, onClose, onDone }: { employee: EmployeeDetail; onClose: () => void; onDone: (text: string) => void }) {
  const rest = useEmployment({ profileId: employee.id, active: employee.status === "active", employment: (employee.employment ?? null) as StaffEmployment | null, onClose, onSaved: () => undefined }, true, true);
  const v = usePayrollForm({ profileId: employee.id, part: "job", beside: { body: rest.body, check: rest.check, save: rest.saveWith }, onClose, onDone });
  return <div data-testid="employee-job-form">{v.body}<div className="mt-4 flex flex-wrap justify-end gap-2">{v.footer}</div></div>;
}
