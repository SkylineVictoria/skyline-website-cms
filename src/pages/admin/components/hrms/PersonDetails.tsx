// HR-SCREENS-COMPACT (owner 2026-12-29): Details of an employee as four small cards, each edited in place: Personal, Contact and address, Job, Emergency contact.
// rule-policy: technical hr-screens-compact 2026-12-29 owner (HR-SCREENS-COMPACT): screen layout; what may be saved is decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useRef, useState } from "react";
import { ALERT } from "@/components/hr/HrUi";
import InfoCard from "@/components/hr/InfoCard";
import EmergencyContactFields from "@/components/shared/wizard/EmergencyContactFields";
import { Button } from "@/pages/admin/components/ui";
import { saveEmergencyContact, type EmergencyContact, type EmployeeDetail } from "@/lib/employeesApi";
import { fmtDate } from "@/lib/hrTime";
import { EMPLOYMENT_TYPE_LABEL } from "@/lib/jobs";
import { useDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";
import { adminStaffDetail, type StaffEmployment, type StaffProfile } from "@/lib/staffApi";
import { formatPhone } from "../../../../../supabase/functions/_shared/validation/phone";
import { EmploymentPart } from "./EmploymentDialog";
import { PayrollPartForm } from "./PayrollCard";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const day = (v: string | null | undefined) => (v ? fmtDate(v, { day: "numeric", month: "short", year: "numeric" }) : "");

function EmergencyPart({ profileId, saved, onClose, onSaved }: { profileId: string; saved: EmergencyContact; onClose: () => void; onSaved: () => void }) {
  const form = useRef<HTMLFormElement>(null), [value, setValue] = useState(saved), [errors, setErrors] = useState<Partial<Record<keyof EmergencyContact, string>>>({}), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const save = async () => {
    // the phone box keeps its number in a hidden input
    const phone = String(new FormData(form.current!).get("emergency_phone") ?? "").trim(); setBusy(true); setError(""); setErrors({});
    try { const r = await saveEmergencyContact(profileId, { ...value, phone }); if (r.saved) onSaved(); else { setErrors(r.errors ?? {}); setValue((v) => ({ ...v, phone })); } } catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  return <form ref={form} noValidate onSubmit={(e) => { e.preventDefault(); if (!busy) void save(); }} data-testid="employee-emergency-form">
    <EmergencyContactFields idPrefix="employee-" testIdPrefix="employee-" who="them" names={{ name: "emergency_name", phone: "emergency_phone", relationship: "emergency_relationship" }} values={value} errors={errors} onChange={(field, v) => { setValue((c) => ({ ...c, [field]: v })); setErrors((c) => ({ ...c, [field]: undefined })); }} />
    {error ? <p role="alert" className={`mt-3 ${ALERT}`}>{error}</p> : null}
    <div className="mt-4 flex flex-wrap justify-end gap-2"><Button size="sm" variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button size="sm" type="submit" disabled={busy} data-testid="employee-emergency-save">{busy ? "Saving…" : "Save"}</Button></div></form>;
}

export default function PersonDetails({ employee, onSaved }: { employee: EmployeeDetail; onSaved: (message: string) => void }) {
  const [p, setP] = useState<StaffProfile | null>(null), [error, setError] = useState(""), [editing, setEditing] = useState<"" | "personal" | "contact" | "job" | "emergency">("");
  const load = useCallback(async () => { try { setP((await adminStaffDetail(employee.id)).profile); setError(""); } catch (e) { setError(messageOf(e)); } }, [employee.id]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const done = (message: string) => { setEditing(""); void load(); onSaved(message); }, close = () => setEditing("");
  const person = { firstName: employee.firstName, lastName: employee.lastName, email: employee.email, phone: employee.phone, hasLogin: employee.hasLogin }, job = employee.employment, wait = <span className="inline-block h-4 w-28 animate-pulse rounded bg-background-200 align-middle" aria-label="Loading" />;
  const later = (value: string | null | undefined) => (p || error ? value ?? "" : wait);
  const address = p ? [[p.address_line2, p.address_street].filter(Boolean).join(", "), [p.address_suburb, p.address_state, p.address_postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ") : "";
  const signIn = employee.hasLogin && employee.passwordSet ? "Can sign in" : employee.hasLogin ? "Link sent" : "No login yet";
  return <div className="space-y-4" data-testid="employee-details">
    {error ? <p role="alert" className={ALERT}>{error}</p> : null}
    <div className="grid grid-cols-1 items-start gap-4 lg:grid-cols-2"><div className="min-w-0 space-y-4">
      <InfoCard title="Personal" testId="employee-personal" onEdit={() => setEditing("personal")} editing={editing === "personal" ? <PayrollPartForm profileId={employee.id} part="personal" person={person} onClose={close} onDone={done} /> : null}
        rows={[{ label: "Name", value: showName(`${employee.firstName} ${employee.lastName}`) }, { label: "Date of birth", value: later(day(p?.date_of_birth)), testId: "employee-birth" }]} />
      <InfoCard title="Contact and address" testId="employee-contact" onEdit={() => setEditing("contact")} editing={editing === "contact" ? <PayrollPartForm profileId={employee.id} part="contact" person={person} onClose={close} onDone={done} /> : null}
        rows={[{ label: "Email", value: <span className="break-all">{employee.email}</span> }, { label: "Mobile", value: formatPhone(employee.phone) }, { label: "Home address", value: later(address), testId: "employee-address" },
          { label: "My HR sign-in", value: `${signIn}${employee.status === "active" && signIn !== "Can sign in" ? ". Cannot punch in yet." : ""}`, testId: "employee-login-state", fixed: true }]} />
      </div><div className="min-w-0 space-y-4">
      <InfoCard title="Job" testId="employee-job" onEdit={() => setEditing("job")} editing={editing === "job" ? <EmploymentPart profileId={employee.id} active={employee.status === "active"} employment={(job ?? null) as StaffEmployment | null} onClose={close} onSaved={() => done("Job details saved.")} /> : null}
        rows={[{ label: "Job title", value: job?.jobTitle }, { label: "Job type", value: job?.employmentType ? EMPLOYMENT_TYPE_LABEL[job.employmentType] : "" }, { label: "Work location", value: job?.workLocation }, { label: "Department", value: job?.department }, { label: "Manager", value: job?.managerName },
          { label: "Start date", value: day(job?.joiningDate), testId: "employee-start", fixed: true }]} />
      <InfoCard title="Emergency contact" testId="employee-emergency" onEdit={p ? () => setEditing("emergency") : undefined} editing={editing === "emergency" && p ? <EmergencyPart profileId={employee.id} saved={{ name: p.emergency_name, phone: p.emergency_phone_e164 ?? "", relationship: p.emergency_relationship }} onClose={close} onSaved={() => done("Emergency contact saved.")} /> : null}
        rows={[{ label: "Name", value: later(p?.emergency_name) }, { label: "Phone", value: later(p?.emergency_phone_e164 ? formatPhone(p.emergency_phone_e164) : "") }, { label: "Relationship", value: later(p?.emergency_relationship) }]} />
    </div></div></div>;
}
