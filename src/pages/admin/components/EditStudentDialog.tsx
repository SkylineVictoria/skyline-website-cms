import { ruleBool } from "@/lib/businessRules";
import { useEffect, useState } from "react";
import { Button, Field, Modal, Select, TextInput } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { updateStudent, type StudentRow } from "@/pages/admin/lib/businessData";
import { listAgentsOfBusiness, type BusinessAgentOption } from "@/pages/agency/lib/portalApplications";
import { invokePortalUsers } from "@/pages/agency/lib/portalData";
import { PhoneInput } from "@/components/feature/applicationInputs";
import { validateEmail } from "@/pages/agency/lib/userValidation";
import EmailField from "@/components/identity/EmailField";
import { isEmailTakenError } from "@/lib/identity/email";
import { phoneProblem } from "../../../../supabase/functions/_shared/validation/phone";
import { supabase } from "@/pages/admin/lib/supabase";
import { institutionToday } from "@/lib/timeZone";

/** Edit a student's details: name, email, mobile, date of birth, passport, nationality and agent. */
export default function EditStudentDialog({ student, onClose, onSaved }: { student: StudentRow | null; onClose: () => void; onSaved: () => void }) {
  const { push } = useToast();
  const [fullName, setFullName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const mobileShown = ruleBool("admissions.application_mobile_required", false);
  const [dateOfBirth, setDateOfBirth] = useState("");
  const [passportNumber, setPassportNumber] = useState("");
  const [nationality, setNationality] = useState("");
  const [agentId, setAgentId] = useState("");
  const [agents, setAgents] = useState<BusinessAgentOption[]>([]);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [emailError, setEmailError] = useState<unknown>(null);
  const [emailBlocking, setEmailBlocking] = useState(false);
  // OVERSEAS-STUDENT-SUPPORT (owner 2026-12-23): who to contact in an emergency (National Code Std 3.5.2).
  const [emergency, setEmergency] = useState({ name: "", relationship: "", phone: "" });
  const [savedEmergency, setSavedEmergency] = useState({ name: "", relationship: "", phone: "" });

  useEffect(() => {
    setEmailError(null);
    if (!student) return;
    setFullName(student.name ?? "");
    setEmail(student.email ?? "");
    setMobile(student.phone ?? "");
    setDateOfBirth(student.dateOfBirth ? String(student.dateOfBirth).slice(0, 10) : "");
    setPassportNumber(student.passportNumber ?? "");
    setNationality(student.nationality ?? "");
    setAgentId(student.agentId ?? "");
    setError("");
    let active = true;
    setEmergency({ name: "", relationship: "", phone: "" }); setSavedEmergency({ name: "", relationship: "", phone: "" });
    void supabase.from("enrollment_students").select("emergency_contact_name,emergency_contact_relationship,emergency_contact_phone").eq("id", student.id).maybeSingle()
      .then(({ data }) => {
        if (!active || !data) return;
        const row = data as Record<string, string | null>;
        const e = { name: row.emergency_contact_name ?? "", relationship: row.emergency_contact_relationship ?? "", phone: row.emergency_contact_phone ?? "" };
        setEmergency(e); setSavedEmergency(e);
      });
    void listAgentsOfBusiness(student.businessId).then((list) => { if (active) setAgents(list); }).catch(() => { if (active) setAgents([]); });
    return () => { active = false; };
  }, [student]);

  const save = async () => {
    if (!student || emailBlocking) return;
    setError("");
    setEmailError(null);
    const cleanEmail = email.trim().toLowerCase();
    const emailProblem = validateEmail(cleanEmail);
    if (emailProblem) { setError(emailProblem); return; }
    // STUDENT-PHONE-OPTIONAL (owner 2026-11-28): the mobile is not shown or required (a saved one is kept as it is).
    if (mobileShown && !mobile.trim()) { setError("Enter the student's mobile number."); return; }
    const mobileError = mobileShown && mobile.trim() && mobile.trim() !== (student?.phone ?? "").trim() ? phoneProblem(mobile, "mobile") : "";
    if (mobileError) { setError(mobileError); return; }
    const em = { name: emergency.name.trim(), relationship: emergency.relationship.trim(), phone: emergency.phone.trim() };
    // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): an emergency contact is a name with a phone (National Code Std 3.5.2, https://www.legislation.gov.au/F2017L01182/latest/text); no configurable value.
    if (!!em.name !== !!em.phone) { setError("Enter both the emergency contact's name and phone (or clear both)."); return; }
    setBusy(true);
    try {
      await updateStudent(student.id, {
        fullName: fullName.trim(), email: cleanEmail, mobile: mobile.trim(), dateOfBirth, passportNumber: passportNumber.trim(),
        nationality: nationality.trim(), agentId: agentId || null,
      });
      if (em.name !== savedEmergency.name || em.relationship !== savedEmergency.relationship || em.phone !== savedEmergency.phone) {
        const { error: ee } = await supabase.rpc("student_emergency_contact_save", { p_student: student.id, p_name: em.name, p_relationship: em.relationship, p_phone: em.phone });
        if (ee) throw new Error(ee.message);
      }
      // 2026-11-21: a new email reaches everything still pending (applications, offer letters, signing links, queued emails) in the
      // database; a student with a portal login also gets the Supabase change-email flow (confirmation to the new address, notice to the old).
      const emailChanged = cleanEmail !== (student.email ?? "").trim().toLowerCase();
      let note = "";
      if (emailChanged && student.login?.profileId) {
        try {
          const r = await invokePortalUsers({ action: "student_email_change", studentId: student.id }) as { changed?: boolean; confirmationSent?: boolean; warning?: string };
          note = r.warning ? ` ${r.warning}` : r.changed ? ` A confirmation link was sent to ${cleanEmail}; they sign in with the new email once they open it (their previous address was told).` : "";
        } catch (e) { note = ` The student record was saved, but their sign-in email could not be changed: ${e instanceof Error ? e.message : "try again"}.`; }
      }
      push(`${fullName.trim() || cleanEmail} saved.${emailChanged ? " Emails still to be sent (offer letter, signing and payment links, reminders) now go to the new address." : ""}${note}`);
      onSaved();
      onClose();
    } catch (e) {
      // Another student already has this email: shown under the field, not in the red box.
      if (isEmailTakenError(e)) { setEmailError(e); return; }
      setError(e instanceof Error ? e.message : "We could not save this student.");
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal closable={!busy} open={Boolean(student)} onClose={() => { if (!busy) onClose(); }} width="max-w-xl" title="Edit student"
      footer={<>
        <Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button disabled={busy || emailBlocking} onClick={() => void save()}>{busy ? "Saving…" : "Save student"}</Button>
      </>}>
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
        <div className="sm:col-span-2">
          <Field label="Full name" hint="As shown in the passport. The last word is saved as the surname.">
            <TextInput value={fullName} onChange={(e) => setFullName(e.target.value)} maxLength={200} />
          </Field>
        </div>
        <Field label="Email" required>
          <EmailField value={email} onChange={setEmail} maxLength={254} kind="student" context="admin"
            recordId={student?.id ?? null} savedEmail={student?.email ?? null} serverError={emailError}
            onStatusChange={(_status, blocking) => setEmailBlocking(blocking)} />
        </Field>
        {mobileShown ? <div>
          <p className="mb-1.5 text-label font-medium text-foreground-800">Mobile <span className="text-primary-600">*</span></p>
          <div onInput={(e) => { const target = e.target as HTMLInputElement; if (target.name === "student_mobile") setMobile(target.value); }}>
            {/* // rule-policy: technical phone-field PHONE-AU shared phone field: libphonenumber format and check only; whether the number is required is unchanged. */}
            <PhoneInput kind="mobile" key={student?.id ?? "none"} id="edit-student-mobile" name="student_mobile" value={mobile} required locked={busy} placeholder="0412 345 678" />
          </div>
        </div> : null}
        <Field label="Date of birth"><TextInput type="date" value={dateOfBirth} max={institutionToday()} onChange={(e) => setDateOfBirth(e.target.value)} /></Field>
        <Field label="Passport number"><TextInput value={passportNumber} onChange={(e) => setPassportNumber(e.target.value.toUpperCase())} maxLength={40} /></Field>
        <Field label="Nationality"><TextInput value={nationality} onChange={(e) => setNationality(e.target.value)} maxLength={100} /></Field>
        <Field label="Consultant">
          <Select value={agentId} onChange={(e) => setAgentId(e.target.value)}>
            {agentId && !agents.some((a) => a.id === agentId) ? <option value={agentId}>{student?.agentName || "Current consultant"}</option> : null}
            {!agentId ? <option value="">Not assigned</option> : null}
            {/* Only active agents can be chosen; the current one stays listed. */}
            {agents.filter((a) => a.status === "Active" || a.id === agentId).map((a) => <option key={a.id} value={a.id}>{a.name}{a.status !== "Active" ? ` (${a.status})` : ""}</option>)}
          </Select>
        </Field>
        <div className="sm:col-span-2 rounded-md border border-background-200 p-3" data-testid="emergency-contact">
          <p className="mb-2 text-label font-medium text-foreground-800">Emergency contact <span className="font-normal text-foreground-500">(needed for overseas students)</span></p>
          <div className="grid gap-3 sm:grid-cols-3">
            {/* // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): National Code Std 3.5.2 / 6.5 / 6.8; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value. */}
            <Field label="Name"><TextInput value={emergency.name} maxLength={120} onChange={(e) => setEmergency({ ...emergency, name: e.target.value })} /></Field>
            <Field label="Relationship"><TextInput value={emergency.relationship} maxLength={60} placeholder="Mother" onChange={(e) => setEmergency({ ...emergency, relationship: e.target.value })} /></Field>
            {/* // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): National Code Std 3.5.2 / 6.5 / 6.8; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value. */}
            <Field label="Phone"><TextInput value={emergency.phone} maxLength={24} placeholder="+91 98765 43210" onChange={(e) => setEmergency({ ...emergency, phone: e.target.value })} /></Field>
          </div>
        </div>
        {error ? <p role="alert" className="sm:col-span-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800">{error}</p> : null}
      </div>
    </Modal>
  );
}
