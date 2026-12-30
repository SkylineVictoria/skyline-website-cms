import { useEffect, useState } from "react";
import { fmtDate } from "@/lib/hrTime";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import { Link } from "react-router-dom";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { ruleBool } from "@/lib/businessRules";
import { EMPLOYMENT_TYPE_LABEL, OFFER_EMPLOYMENT_TYPES, STAFF_EMPLOYMENT_TYPES, typeOptions } from "@/lib/jobs";
import { adminListStaff, adminSaveEmployment, type StaffDetail, type StaffEmployment, type StaffEmploymentForm, type StaffListRow } from "@/lib/staffApi";
import { listLocations, type HrLocation } from "@/lib/hrmsApi";
import type { EmployeeDetail } from "@/lib/employeesApi";
import { STAFF_LOCATIONS_PATH } from "@/pages/admin/lib/staffRoutes";
import { usePayrollForm } from "./usePayrollForm";


/**
 * The employment fields of hr.employment (HR-02j; 2026-11-11: the work location is picked from HRMS > Locations and the job type is
 * Full time, Part time or Contract, and Casual for people who work here already). The manager is an active employee (searched by name); the joining date is set with the pay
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
    department: employment?.department ?? "", jobTitle: employment?.jobTitle ?? "",
    employmentType: employment?.employmentType ?? "", managerId: employment?.managerId ?? "", locationId: employment?.locationId ?? "",
  });
  const [managerSearch, setManagerSearch] = useState("");
  const [managers, setManagers] = useState<StaffListRow[]>([]);
  const [locations, setLocations] = useState<HrLocation[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const patch = (p: Partial<StaffEmploymentForm>) => setForm((f) => ({ ...f, ...p }));

  useEffect(() => {
    let live = true;
    listLocations().then((rows) => { if (live) setLocations(rows); }, () => { if (live) setLocations([]); });
    return () => { live = false; };
  }, []);
  useEffect(() => {
    let current = true;
    const timer = window.setTimeout(() => {
      void adminListStaff(["active"], managerSearch, 25, 0).then((data) => { if (current) setManagers(data.rows.filter((m) => m.id !== profileId)); }, () => { if (current) setManagers([]); });
    }, 200);
    return () => { current = false; window.clearTimeout(timer); };
  }, [managerSearch, profileId]);

  const save = async () => {
    setBusy(true); setError("");
    try {
      onSaved(await adminSaveEmployment(profileId, form));
    }
    catch (e) { setError(e instanceof Error ? e.message : "The employment details could not be saved."); }
    finally { setBusy(false); }
  };
  const currentManager = employment?.managerId && !managers.some((m) => m.id === employment.managerId) ? { id: employment.managerId, name: employment.managerName ?? "Current manager" } : null;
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
          {rest ? null : <Field label="Job title"><TextInput maxLength={150} value={form.jobTitle} onChange={(e) => patch({ jobTitle: e.target.value })} data-testid="staff-employment-title" /></Field>}
          <Field label="Department"><TextInput maxLength={120} value={form.department} onChange={(e) => patch({ department: e.target.value })} data-testid="staff-employment-department" /></Field>
          <Field label="Job type" hint={turn || undefined}><Select value={form.employmentType} onChange={(e) => patch({ employmentType: e.target.value as StaffEmploymentForm["employmentType"] })} data-testid="staff-employment-type">
            {had ? null : <option value="">{active ? "Choose…" : "Not set"}</option>}{typeOptions(kinds, had).map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t as keyof typeof EMPLOYMENT_TYPE_LABEL] ?? t}</option>)}
          </Select></Field>
          <Field label="Work location" hint={locations && locations.length === 0 ? "No locations yet: add one under HR › Locations." : undefined}>
            <Select value={form.locationId} onChange={(e) => patch({ locationId: e.target.value })} data-testid="staff-employment-location">
              <option value="">Not set</option>
              {choices.map((l) => <option key={l.id} value={l.id}>{l.name}{l.isActive ? "" : " (inactive)"}</option>)}
            </Select>
          </Field>
          <Field label="Find a manager" hint="Active employees only."><TextInput placeholder="Search by name or email" value={managerSearch} onChange={(e) => setManagerSearch(e.target.value)} /></Field>
          <Field label="Manager"><Select value={form.managerId} onChange={(e) => patch({ managerId: e.target.value })} data-testid="staff-employment-manager">
            <option value="">No manager assigned</option>
            {currentManager ? <option value={currentManager.id}>{currentManager.name}</option> : null}
            {managers.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
          </Select></Field>
        </div>
        {rest ? null : <p className="text-xs text-foreground-600">
          Locations are managed under <Link to={STAFF_LOCATIONS_PATH} className="font-semibold text-foreground-950 hover:underline">HR › Locations</Link>. {active ? "The start date is on their employee page, under Details, and their pay is under Pay." : <>The pay type (fortnightly or monthly) is the pay schedule chosen in the pay details. The start date comes from the pay details and is confirmed at activation{employment?.joiningDate ? ` (${fmtDate(employment.joiningDate)})` : ""}.</>}
        </p>}
        {error ? <p role="alert" className={ALERT} data-testid="staff-employment-error">{error}</p> : null}
      </div>
  );
  return { body, footer, busy, saveWith: (jobTitle: string) => adminSaveEmployment(profileId, { ...form, jobTitle }) };
}

/** The whole job in one form with one Save: the title and the start date (with its reason, and sent to Xero when they are paid there) and the rest of the job. */
export function JobPart({ employee, onClose, onDone }: { employee: EmployeeDetail; onClose: () => void; onDone: (text: string) => void }) {
  const rest = useEmployment({ profileId: employee.id, active: employee.status === "active", employment: (employee.employment ?? null) as StaffEmployment | null, onClose, onSaved: () => undefined }, true, true);
  const v = usePayrollForm({ profileId: employee.id, part: "job", beside: { body: rest.body, save: rest.saveWith }, onClose, onDone });
  return <div data-testid="employee-job-form">{v.body}<div className="mt-4 flex flex-wrap justify-end gap-2">{v.footer}</div></div>;
}
