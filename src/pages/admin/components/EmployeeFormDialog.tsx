import { useEffect, useRef, useState, type FormEvent } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { Button, Field, TextInput } from "@/pages/admin/components/ui";
import { EMPTY_EMPLOYEE, employeeProblems, saveEmployee, type EmployeeForm } from "@/lib/employeesApi";
import { staffAdminActions } from "@/lib/staffApi";
import { usePayrollForm } from "@/pages/admin/components/hrms/usePayrollForm";
import EmailField from "@/components/identity/EmailField";
import StaffRolePicker from "@/pages/admin/components/hrms/StaffRolePicker";
import { JobTypeField } from "@/pages/admin/components/hrms/JobType";
import { listStaffRoleTypes, type StaffRoleType } from "@/lib/staffRolesApi";
import { isEmailTakenError } from "@/lib/identity/email";
import { textableMobile } from "@/lib/textableMobile";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";

type Problems = Partial<Record<keyof EmployeeForm, string>>;
/** "active": added as Active at once (documents uploaded by an Admin). "onboard": HR-02 onboarding, the person gets a private link
 *  to add their details and documents; then the offer letter is sent and signed, and the account is activated (employee page). */
type Mode = "active" | "onboard";
export interface EmployeeSaved { id: string; mode: Mode; message: string }

/**
 * Add an employee. Checked here and again by the database. Two ways: Active straight away, or Start onboarding (the offer letter first).
 * Their name, email and mobile are changed on their page, under Details (HR-JOB-FORM-TIDY).
 */
export default function EmployeeFormDialog({ onClose, onSaved, defaultRole }: {
  onClose: () => void; onSaved: (id: string, result?: EmployeeSaved) => void;
  /** ADD-TRAINER (owner 2026-12-09: "default selection is Trainer since it comes from Trainers, and mobile is not needed"): the role picked at
   *  the start (matched by key or label, case ignored), still changeable. */
  defaultRole?: string;
}) {
  // ADD-EMPLOYEE-LEAN (owner 2026-12-09: "no need for bank details", mobile crossed out): adding anyone asks neither.
  // rule-policy: technical add-employee-lean 2026-12-09 owner (ADD-EMPLOYEE-LEAN): fewer fields when adding; the database accepts a blank mobile (20261209362000). No configurable value.
  // PAYROLL-ONE-PLACE (owner 2026-12-29): after "Add as Active now" the Payroll form follows in the same drawer.
  // rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; the rules are on the server and in fixedRules.ts; no configurable value.
  const [added, setAdded] = useState<EmployeeSaved | null>(null), paid = useRef("");
  const finish = () => { if (added) onSaved(added.id, paid.current ? { ...added, message: `${added.message} Payroll: ${paid.current}` } : added); };
  const payroll = usePayrollForm({ profileId: added?.id ?? null, added: true, onClose: finish, onDone: (text) => { paid.current = text; } });
  const [form, setForm] = useState<EmployeeForm>(EMPTY_EMPLOYEE);
  const [mode, setMode] = useState<Mode>("onboard");
  const [problems, setProblems] = useState<Problems>({});
  const [touched, setTouched] = useState(false);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [emailError, setEmailError] = useState<unknown>(null);
  const [emailBlocking, setEmailBlocking] = useState(false);
  // Once the person is saved, a retry edits them instead of adding them twice.
  const [savedId, setSavedId] = useState<string | null>(null);
  // Onboarding asks only name, email and role: the person adds their mobile and documents through the link.
  const [role, setRole] = useState<StaffRoleType | null>(null);
  const [roleProblem, setRoleProblem] = useState("");
  // HR-CASUAL-LEAVE (owner 2026-12-30): somebody added as Active has a job type from the start; for an offer it is in the offer details.
  const [jobType, setJobType] = useState(""), [jobTypeProblem, setJobTypeProblem] = useState("");
  // rule-policy: technical add-trainer 2026-12-09 owner (ADD-TRAINER): a starting role from the page the form was opened on; no configurable value.
  useEffect(() => {
    if (!defaultRole) return;
    let live = true;
    const want = defaultRole.toLowerCase();
    void listStaffRoleTypes().then((list) => { if (live) setRole((cur) => cur ?? list.find((r) => r.key.toLowerCase() === want || r.label.toLowerCase() === want) ?? null); }).catch(() => undefined);
    return () => { live = false; };
  }, [defaultRole]);
  // COURSE-TRAINERS-ONLY (owner 2026-12-09: "when a trainer is getting active we must select his courses"): a Trainer added as Active
  // picks the courses they teach here; the database refuses an active Trainer without courses.
  // rule-policy: technical course-trainers-only 2026-12-09 owner (COURSE-TRAINERS-ONLY): at least one course for an active Trainer; no configurable value.
  const askCourses = mode === "active" && role?.access === "trainer";
  const [courseIds, setCourseIds] = useState<string[]>([]);
  const [courseList, setCourseList] = useState<RtoCourse[]>([]);
  const [coursesProblem, setCoursesProblem] = useState("");
  useEffect(() => { if (askCourses && !courseList.length) rto<RtoCourse[]>("course_list").then(setCourseList).catch(() => setCourseList([])); }, [askCourses, courseList.length]);

  const patch = (next: Partial<EmployeeForm>) => {
    const value = { ...form, ...next };
    setForm(value);
    if (touched) setProblems(problemsFor(value));
  };
  const problemsFor = (value: EmployeeForm) => {
    const found = employeeProblems(value);
    delete found.phone; // STAFF-MOBILE-OPTIONAL: nobody is asked for one here
    return found;
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (busy || emailBlocking) return;
    const found = problemsFor(form);
    const missingRole = !role ? "Choose a role." : "", missingType = mode === "active" && !savedId && !jobType ? "Choose their job type." : "";
    // TRAINER-NO-COURSE-NEEDED (owner 2026-12-21): courses are optional; a trainer is saved without a Skyline course.
    const missingCourses = "";
    setTouched(true); setProblems(found); setRoleProblem(missingRole); setJobTypeProblem(missingType); setCoursesProblem(missingCourses); setError(""); setEmailError(null);
    if (Object.keys(found).length || missingRole || missingType || missingCourses) return;
    setBusy(true);
    let personId = savedId;
    let message = "";
    try {
      if (!personId && mode === "onboard") {
        // HR-02 "Add staff member": creates their application and emails the document link (staff-admin).
        try {
          const result = await staffAdminActions.add({ firstName: form.firstName.trim(), lastName: form.lastName.trim(), email: form.email.trim().toLowerCase(), phone: textableMobile(form.phone) ? form.phone : undefined, roleType: role?.key ?? null, offerFirst: true });
          personId = result.profileId ?? null;
          // STAFF-OFFER-FULL-PART-TIME: nothing is emailed yet; the offer letter (with their set-password link) is the first email.
          message = "Added. Now enter the offer details (position, job type, salary or rate, hours, start date), then send the offer letter. They create their password, accept or decline, and add their documents after signing.";
        } catch (err) {
          const created = (err as { result?: { profileId?: string } }).result?.profileId;
          if (!created) throw err;
          personId = created; // created; only the email failed: their page shows why and lets you send it again
          message = `Added, but the document link email failed: ${err instanceof Error ? err.message : "unknown error"}. Send it again on this page.`;
        }
        if (!personId) throw new Error("The staff member could not be added.");
      } else {
        personId = await saveEmployee(personId, form, personId ? null : role?.key ?? null, askCourses ? courseIds : undefined, personId ? undefined : jobType);
        message = "Employee added as Active. Upload their documents below.";
      }
      setSavedId(personId);
      const done: EmployeeSaved = { id: personId, mode, message };
      if (mode === "active") { setAdded(done); return; }
      onSaved(personId, done);
    } catch (err) {
      // An email already used by another staff profile is shown on the email field, not in the banner.
      if (isEmailTakenError(err)) { setEmailError(err); return; }
      setError(err instanceof Error ? err.message : "The employee could not be saved.");
    }
    finally { setBusy(false); }
  };

  const field = (key: keyof EmployeeForm, label: string, props: Record<string, unknown>) => (
    <div>
      <Field label={label} required>
        <TextInput value={form[key]} onChange={(e) => patch({ [key]: e.target.value })} aria-invalid={Boolean(problems[key])} data-testid={`employee-${key}`} disabled={Boolean(savedId)} {...props} />
      </Field>
      {problems[key] ? <p role="alert" className="mt-1 text-xs text-foreground-950">{problems[key]}</p> : null}
    </div>
  );

  const option = (value: Mode, title: string, text: string) => (
    <label className={`flex cursor-pointer gap-3 rounded-md border p-3 text-sm ${mode === value ? "border-primary-400 bg-primary-50" : "border-background-300"}`}>
      <input type="radio" name="employee-mode" className="mt-1" checked={mode === value} disabled={busy || Boolean(savedId)} onChange={() => setMode(value)} data-testid={`employee-mode-${value}`} />
      <span><span className="block font-semibold text-foreground-950">{title}</span><span className="text-foreground-700">{text}</span></span>
    </label>
  );

  return (
    <Modal closable={!busy && !payroll.busy} open width="max-w-2xl" fresh={added ? payroll.fresh : ""} title={added ? payroll.title : "Add employee"} onClose={() => { if (added) finish(); else if (!busy) onClose(); }}
      footer={added ? payroll.footer : <><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button>
        <Button type="submit" form="employee-form" disabled={busy || emailBlocking} data-testid="employee-save">
          {busy ? "Saving…" : mode === "onboard" ? "Save and add offer details" : "Add employee"}</Button></>}>
      {added ? payroll.body : <form id="employee-form" noValidate className="space-y-4" onSubmit={(e) => void submit(e)}>
        <fieldset className="grid grid-cols-1 gap-2 sm:grid-cols-2" data-testid="employee-mode">
            <legend className="mb-1.5 text-label font-medium text-foreground-800">How do you want to add them?</legend>
            {option("onboard", "Send an offer", "Name, email and role, then the offer details. They get the offer letter by email, create their password, accept or decline, then add their documents.")}
            {option("active", "Add as Active now", "No emails. They are Active straight away and you upload their documents yourself.")}
          </fieldset>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field("firstName", "First name", { maxLength: 100, autoComplete: "off", autoFocus: true })}
          {field("lastName", "Last name", { maxLength: 100, autoComplete: "off" })}
        </div>
        <div>
          <Field label="Email" required>
            <EmailField
              value={form.email}
              onChange={(email) => patch({ email })}
              kind="hr_staff"
              context="admin"
              recordId={null}
              savedEmail={null}
              serverError={emailError}
              onStatusChange={(_status, blocking) => setEmailBlocking(blocking)}
              aria-invalid={Boolean(problems.email)}
              data-testid="employee-email"
              disabled={Boolean(savedId)}
              maxLength={254}
              autoComplete="off"
              inputMode="email"
            />
          </Field>
          {problems.email ? <p role="alert" className="mt-1 text-xs text-foreground-950">{problems.email}</p> : null}
        </div>
        {/* ADD-ACTIVE-ROLE (owner 2026-12-09: "Add as Active now and Send an offer should be the same"): the role in both ways of adding,
            labelled once (the search box carries its own "Role" label; the chosen role shows under this one). */}
          <div>
            {role ? <p className="mb-1.5 text-label font-medium text-foreground-800">Role <span className="text-primary-600">*</span></p> : null}
            <StaffRolePicker value={role} onChange={(next) => { setRole(next); if (next) setRoleProblem(""); }} disabled={busy || Boolean(savedId)} problem={roleProblem} />
          </div>
        {mode === "active" ? <JobTypeField value={jobType} onChange={(v) => { setJobType(v); if (v) setJobTypeProblem(""); }} disabled={busy || Boolean(savedId)} problem={jobTypeProblem} testId="employee-job-type-add" /> : null}
        {askCourses ? <div data-testid="employee-add-courses">
          <p className="mb-1.5 text-label font-medium text-foreground-800">Courses they teach (optional)</p>
          <p className="mb-1.5 text-xs text-foreground-600">A trainer can only be put on the batches and classes of these courses.</p>
          <CoursesMultiSelect courses={courseList} value={courseIds} onChange={(v) => { setCourseIds(v); if (v.length) setCoursesProblem(""); }} disabled={busy || Boolean(savedId)} />
          {coursesProblem ? <p role="alert" className="mt-1 text-xs text-foreground-950">{coursesProblem}</p> : null}
        </div> : null}
        {error ? <p role="alert" className="rounded-md border border-background-300 bg-background-100 px-3 py-2 text-sm text-foreground-950">{error}</p> : null}
      </form>}
    </Modal>
  );
}
