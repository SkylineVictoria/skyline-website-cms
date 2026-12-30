// ADD-STUDENT-ENROLMENT-FORM (owner 2026-12-21): Add student goes straight to the enrolment form. The form opens on its personal details
// (first name, last name, email, mobile); nothing is saved until this step is saved with a name and an email: then the student record is
// created (the one-email-per-role check first, with the same "email already in use" words as before) and the application is started for
// them, and the rest of the form (passport, ...) follows in the wizard. Closing before that saves nothing (no empty student).
// The agency and consultant come from Add student (admin) or from the agent filling the form (agency portal); a SLIT admin with no
// consultant chosen adds a direct student (SLIT's own business), as before.
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import EmailField from "@/components/identity/EmailField";
import EmailWhereLink from "@/components/identity/EmailWhereLink";
import { activateAgent, getBusiness, setBusinessStatus } from "@/pages/admin/lib/businessData";
import { agentPickable, createApplicationForStudent, findAgentByProfile, findStudentByEmail, listAgentsOfBusiness, listInstitutionCourses, saveStudent, saveWizardDraft, type BusinessAgentOption } from "@/pages/agency/lib/portalApplications";
import { isEmailTakenError, normalizeEmail, type EmailAvailability, type EmailWhere } from "@/lib/identity/email";
import { leadForEnrolment, leadEnrolmentStarted, type LeadStart } from "@/pages/admin/social/leadStart";
import { validateEmail } from "@/pages/agency/lib/userValidation";

function newClientKey(): string {
  if (typeof crypto !== "undefined" && typeof crypto.randomUUID === "function") return crypto.randomUUID();
  return `key-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
}
const TAKEN = "A student with this email already exists. Start their application from Applications.";

export default function EnrolmentFirstStep({ area, businessId, agentId, profileId, leadId = null, onStarted, onCancel }: {
  area: "cms" | "portal"; businessId: string | null; agentId: string | null; profileId: string | null;
  /** SOCIAL: a lead's enrolment form opens filled in. */ leadId?: string | null;
  onStarted: (applicationId: string) => void; onCancel: () => void;
}) {
  const [business, setBusiness] = useState<{ id: string; name: string; status: string; direct: boolean } | null>(null);
  const [agent, setAgent] = useState<BusinessAgentOption | null>(null);
  const [loading, setLoading] = useState(true);
  const [firstName, setFirstName] = useState("");
  const [lastName, setLastName] = useState("");
  const [email, setEmail] = useState("");
  const [mobile, setMobile] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [field, setField] = useState<Record<string, string>>({});
  const [emailError, setEmailError] = useState<unknown>(null);
  const [emailWhere, setEmailWhere] = useState<EmailWhere | null>(null);
  const [emailBlocked, setEmailBlocked] = useState(false);
  // A student saved whose application could not be started: Try again starts it for the same student (never a second student).
  const saved = useRef<string | null>(null);
  const clientKey = useRef(newClientKey());

  useEffect(() => {
    let live = true;
    void (async () => {
      try {
        if (area === "portal" && profileId) {
          const own = await findAgentByProfile(profileId).catch(() => null);
          if (live && own && agentPickable(own)) setAgent(own);
          return;
        }
        if (businessId) {
          const detail = await getBusiness(businessId).catch(() => null);
          if (live && detail) setBusiness({ id: businessId, name: detail.name, status: detail.status, direct: Boolean(detail.isDirect) });
          if (agentId) {
            const found = (await listAgentsOfBusiness(businessId).catch(() => [])).find((a) => a.id === agentId) ?? null;
            if (live) setAgent(found);
          }
        }
      } finally { if (live) setLoading(false); }
    })();
    return () => { live = false; };
  }, [area, businessId, agentId, profileId]);

  const lead = useRef<LeadStart | null>(null);
  useEffect(() => {
    if (!leadId || area !== "cms") return;
    let live = true;
    leadForEnrolment(leadId).then((l) => { if (!live) return; lead.current = l; setFirstName((v) => v || l.firstName); setLastName((v) => v || l.lastName); setEmail((v) => v || l.email); setMobile((v) => v || l.phone); })
      .catch((e) => { if (live) setError(e instanceof Error ? e.message : "The lead could not be opened. Fill in the form by hand."); });
    return () => { live = false; };
  }, [leadId, area]);

  const checkEmail = useCallback(async (value: string): Promise<EmailAvailability> => {
    const result = await findStudentByEmail(value);
    // rule-policy: technical email-in-use-where 2026-12-08 owner (EMAIL-IN-USE-WHERE): one email one role; a student's sign-in goes with them; where an email is used, for Admin / RTO Manager only; no configurable value.
    setEmailWhere(result.status === "in_use" ? result.where : null);
    if (result.status === "in_use") return { available: false, message: result.message, details: result.detail, where: result.where };
    return result.status === "taken" || result.status === "student" ? { available: false, message: TAKEN } : { available: true, message: null };
  }, []);

  const save = async () => {
    if (busy) return;
    const address = normalizeEmail(email);
    const errors: Record<string, string> = {};
    if (!firstName.trim()) errors.firstName = "Enter the first name.";
    if (!lastName.trim()) errors.lastName = "Enter the last name.";
    const emailIssue = validateEmail(address);
    if (emailIssue) errors.email = emailIssue;
    if (area === "portal" && !agent) errors.form = brandText("Your consultant record could not be found. Ask your agency's Global Admin or SLIT.");
    setField(errors); setError(""); setEmailError(null);
    if (Object.keys(errors).length) { if (errors.form) setError(errors.form); return; }
    setBusy(true);
    try {
      let studentId = saved.current;
      if (!studentId) {
        const lookup = await findStudentByEmail(address);
        // rule-policy: technical student-email-step-one-role STUDENT-EMAIL-STEP-ONE-ROLE (owner 2026-12-03): Add refuses another role's email with the save's words; no configurable value.
        if (lookup.status === "in_use") { setEmailWhere(lookup.where); setError(lookup.detail ? `${lookup.message} ${lookup.detail}` : lookup.message); return; }
        if (lookup.status !== "free") { setError(TAKEN); return; }
        if (area === "cms" && business && business.status !== "Active") await setBusinessStatus(business.id, "Active");
        if (area === "cms" && business && agent && agent.status === "Inactive") await activateAgent({ agentId: agent.id, businessId: business.id, name: agent.name, email: agent.email, role: agent.role });
        const student = await saveStudent({ agentId: agent ? agent.id : null, fullName: `${firstName.trim()} ${lastName.trim()}`, firstName: firstName.trim(), lastName: lastName.trim(), email: address, mobile });
        studentId = student.id; saved.current = student.id;
      }
      const { id } = await createApplicationForStudent(clientKey.current, studentId);
      if (mobile.trim()) await saveWizardDraft(id, { values: { mobile: mobile.trim() } }).catch(() => undefined);
      if (leadId) {
        const course = lead.current?.courseId ? (await listInstitutionCourses().catch(() => [])).find((c) => c.courseId === lead.current?.courseId) : undefined;
        if (course) { const choice = `${course.code} - ${course.title}`; await saveWizardDraft(id, { values: { courses_of_interest: [choice] }, courses: [course], wizard: { courseChoice: choice } }).catch(() => undefined); }
        await leadEnrolmentStarted(leadId).catch(() => undefined);
      }
      onStarted(id);
    } catch (e) {
      if (isEmailTakenError(e)) { setEmailError(e); return; }
      setError(e instanceof Error ? e.message : "The enrolment form could not be started.");
    } finally { setBusy(false); }
  };

  const input = (bad: boolean) => `w-full rounded-md border bg-background-50 px-3 py-2.5 text-sm text-foreground-950 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-400/40 ${bad ? "border-red-400" : "border-background-300"}`;
  const who = area === "cms"
    ? [business?.name ?? (businessId ? "" : brandText("SLIT (direct student)")), business?.direct || !agentId ? "no consultant" : agent?.name ?? ""].filter(Boolean).join(" · ")
    : agent ? `Consultant: ${agent.name}` : "";
  return <div className="mx-auto max-w-2xl space-y-5 px-4 py-6" data-testid="enrolment-first-step">
    <div>
      <p className="text-xs font-semibold uppercase tracking-wide text-primary-700">Enrolment form · Step 1</p>
      <h1 className="font-heading text-2xl font-semibold text-foreground-950">Personal details</h1>
      <p className="mt-1 text-sm text-foreground-600">The student is saved when you continue; the rest of the form (passport, address, course) follows. Closing now saves nothing.</p>
      {who && !loading ? <p className="mt-2 inline-flex items-center gap-1.5 rounded-full border border-background-200 bg-background-50 px-3 py-1 text-xs text-foreground-700" data-testid="enrolment-first-who">
        <i className="ri-building-line" aria-hidden="true" />{who}</p> : null}
    </div>
    <form className="space-y-4 rounded-xl border border-background-200 bg-white p-5" noValidate onSubmit={(e) => { e.preventDefault(); void save(); }}>
      <div className="grid gap-4 sm:grid-cols-2">
        <label className="block"><span className="mb-1.5 block text-sm font-medium text-foreground-800">First name <span className="text-primary-600">*</span></span>
          <input className={input(!!field.firstName)} value={firstName} maxLength={100} autoFocus autoComplete="off" disabled={busy || !!saved.current}
            onChange={(e) => { setFirstName(e.target.value); setField((f) => ({ ...f, firstName: "" })); }} data-testid="enrolment-first-name" />
          {field.firstName ? <span className="mt-1 block text-xs text-red-700">{field.firstName}</span> : null}</label>
        <label className="block"><span className="mb-1.5 block text-sm font-medium text-foreground-800">Last name <span className="text-primary-600">*</span></span>
          <input className={input(!!field.lastName)} value={lastName} maxLength={100} autoComplete="off" disabled={busy || !!saved.current}
            onChange={(e) => { setLastName(e.target.value); setField((f) => ({ ...f, lastName: "" })); }} data-testid="enrolment-last-name" />
          {field.lastName ? <span className="mt-1 block text-xs text-red-700">{field.lastName}</span> : null}</label>
      </div>
      <div>
        <label htmlFor="enrolment-email" className="mb-1.5 block text-sm font-medium text-foreground-800">Email <span className="text-primary-600">*</span></label>
        <EmailField id="enrolment-email" name="email" required maxLength={254} kind="student" context={area === "cms" ? "admin" : "portal"} disabled={busy || !!saved.current}
          value={email} onChange={(value) => { setEmail(value); setError(""); setField((f) => ({ ...f, email: "" })); }} serverError={emailError} checker={checkEmail}
          takenAction={emailWhere ? <EmailWhereLink where={emailWhere} /> : undefined} onStatusChange={(_s, blocked) => setEmailBlocked(blocked)} data-testid="enrolment-email" />
        {field.email ? <span className="mt-1 block text-xs text-red-700">{field.email}</span> : null}
      </div>
      <label className="block"><span className="mb-1.5 block text-sm font-medium text-foreground-800">Mobile <span className="font-normal text-foreground-500">(optional)</span></span>
        <input className={input(false)} value={mobile} maxLength={30} inputMode="tel" autoComplete="off" disabled={busy || !!saved.current} onChange={(e) => setMobile(e.target.value)} data-testid="enrolment-mobile" /></label>
      {error ? <div role="alert" className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-800" data-testid="enrolment-first-error"><p>{error}</p>
        {emailWhere ? <div className="mt-1"><EmailWhereLink where={emailWhere} /></div> : null}</div> : null}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-background-100 pt-4">
        <button type="button" className="rounded-md border border-background-300 px-4 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50" disabled={busy}
          onClick={onCancel} data-testid="enrolment-first-cancel">Cancel</button>
        <button type="submit" className="inline-flex items-center gap-2 rounded-md bg-primary-600 px-5 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:cursor-not-allowed disabled:opacity-50"
          disabled={busy || loading || emailBlocked} data-testid="enrolment-first-save">{busy ? "Saving…" : saved.current ? "Try again" : "Save and continue"} <i className="ri-arrow-right-line" aria-hidden="true" /></button>
      </div>
    </form>
  </div>;
}
