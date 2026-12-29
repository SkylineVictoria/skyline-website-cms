import { useEffect, useState } from "react";
import { fmtDate } from "@/lib/hrTime";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import { Link } from "react-router-dom";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { EMPLOYMENT_TYPE_LABEL, STAFF_EMPLOYMENT_TYPES, typeOptions } from "@/lib/jobs";
import { adminListStaff, adminSaveEmployment, type StaffDetail, type StaffEmployment, type StaffEmploymentForm, type StaffListRow } from "@/lib/staffApi";
import { listLocations, type HrLocation } from "@/lib/hrmsApi";
import { STAFF_LOCATIONS_PATH } from "@/pages/admin/lib/staffRoutes";


/**
 * The employment fields of hr.employment (HR-02j; 2026-11-11: the work location is picked from HRMS > Locations and the job type is
 * Full time, Part time or Contract). The manager is an active employee (searched by name); the joining date is set with the pay
 * details, and for active people on the Payroll form with a reason (PAYROLL-ONE-PLACE). Used on the onboarding page and on Staff > Employees for active people.
 */
interface Props { profileId: string; /** They work here already: the start date and pay are on the Payroll form. */ active?: boolean; employment: StaffEmployment | null; onClose: () => void; onSaved: (detail: StaffDetail) => void }
export default function EmploymentDialog(props: Props) {
  const v = useEmployment(props);
  return <Modal closable={!v.busy} open title="Employment details" onClose={() => { if (!v.busy) props.onClose(); }} footer={v.footer}>{v.body}</Modal>;
}
/** The same boxes inside the Job card of an employee (HR-SCREENS-COMPACT). */
export function EmploymentPart(props: Props) {
  const v = useEmployment(props, true);
  return <div>{v.body}<div className="mt-4 flex flex-wrap justify-end gap-2">{v.footer}</div></div>;
}
function useEmployment({ profileId, employment, active = false, onClose, onSaved }: Props, small = false) {
  const [form, setForm] = useState<StaffEmploymentForm>({
    department: employment?.department ?? "", jobTitle: employment?.jobTitle ?? "",
    employmentType: employment?.employmentType === "casual" ? "" : (employment?.employmentType ?? ""), managerId: employment?.managerId ?? "", locationId: employment?.locationId ?? "",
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
  const size = small ? "sm" as const : "md" as const;
  const footer = <><Button variant="outline" size={size} disabled={busy} onClick={onClose}>Cancel</Button><Button size={size} disabled={busy} onClick={() => void save()} data-testid="staff-employment-save">{busy ? "Saving…" : "Save"}</Button></>;
  const body = (
      <div className="space-y-3" data-testid="staff-employment-dialog">
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <Field label="Job title"><TextInput maxLength={150} value={form.jobTitle} onChange={(e) => patch({ jobTitle: e.target.value })} data-testid="staff-employment-title" /></Field>
          <Field label="Department"><TextInput maxLength={120} value={form.department} onChange={(e) => patch({ department: e.target.value })} data-testid="staff-employment-department" /></Field>
          <Field label="Job type"><Select value={form.employmentType} onChange={(e) => patch({ employmentType: e.target.value as StaffEmploymentForm["employmentType"] })} data-testid="staff-employment-type">
            <option value="">Not set</option>{typeOptions(STAFF_EMPLOYMENT_TYPES, form.employmentType).map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t as keyof typeof EMPLOYMENT_TYPE_LABEL] ?? t}</option>)}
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
        <p className="text-xs text-foreground-600">
          Locations are managed under <Link to={STAFF_LOCATIONS_PATH} className="font-semibold text-foreground-950 hover:underline">HR › Locations</Link>. {active ? "The start date, pay schedule and pay are on the Payroll form, under Pay and bank." : <>The pay type (fortnightly or monthly) is the pay schedule chosen in the pay details. The start date comes from the pay details and is confirmed at activation{employment?.joiningDate ? ` (${fmtDate(employment.joiningDate)})` : ""}.</>}
        </p>
        {error ? <p role="alert" className={ALERT} data-testid="staff-employment-error">{error}</p> : null}
      </div>
  );
  return { body, footer, busy };
}
