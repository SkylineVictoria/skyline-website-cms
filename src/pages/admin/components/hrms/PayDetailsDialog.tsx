import { useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { Button, Field, Modal, Select, TextInput } from "@/pages/admin/components/ui";
import { EMPLOYMENT_TYPE_LABEL, STAFF_EMPLOYMENT_TYPES, typeOptions } from "@/lib/jobs";
import { STAFF_LOCATIONS_PATH } from "@/pages/admin/lib/staffRoutes";
import { adminListStaff, adminSavePayDetails, type OnboardingPayDetails, type PayDetailsForm, type StaffListRow, type StaffOnboarding } from "@/lib/staffApi";
import { payDetailsProblems, type PayDetailsInput } from "@/lib/staffStatus";
import { rto, type RtoCourse } from "@/pages/admin/lib/rto";
import { CoursesMultiSelect } from "@/pages/admin/lib/courseTrainersUi";

const ALERT = "rounded-md border border-primary-200 bg-primary-50 px-3 py-2 text-sm text-primary-900";

/**
 * "Add pay details" (after every required document is approved, before the offer): position, employment type, start date, pay
 * basis and rate, pay schedule, hours per week, reporting manager and the fields payroll and the Xero export use. Everything is
 * checked here and again by hr_admin_onboarding_pay_save; the values fill the offer letter.
 */
export default function PayDetailsDialog({ profileId, current, courses: taught = [], onClose, onSaved }: {
  profileId: string; current: OnboardingPayDetails; courses?: StaffOnboarding["courses"]; onClose: () => void; onSaved: (next: StaffOnboarding) => void;
}) {
  const e = current.employment;
  const p = current.pay;
  const [form, setForm] = useState<PayDetailsForm>({
    jobTitle: e?.jobTitle ?? "", department: e?.department ?? "", employmentType: e?.employmentType === "casual" ? "" : (e?.employmentType ?? ""), startDate: e?.joiningDate ?? "",
    locationId: e?.locationId ?? "", managerId: e?.managerId ?? "", payBasis: p.payBasis ?? "", rate: p.rate === null || p.rate === undefined ? "" : String(p.rate),
    payScheduleId: p.payScheduleId ?? "", hoursPerWeek: p.ordinaryHoursWeek === null || p.ordinaryHoursWeek === undefined ? "" : String(p.ordinaryHoursWeek),
    award: p.award ?? "", xeroEmployeeId: p.xeroEmployeeId ?? "",
    // COURSE-TRAINERS (owner, 2026-12-08): pre-filled with the confirmed and suggested courses
    courseIds: (taught ?? []).filter((c) => c.status !== "removed").map((c) => c.courseId),
  });
  // rule-policy: technical course-trainers 2026-12-08 owner (COURSE-TRAINERS): optional "Courses they teach" on the offer details; the database saves them. No configurable value.
  const [allCourses, setAllCourses] = useState<RtoCourse[]>([]);
  useEffect(() => { rto<RtoCourse[]>("course_list").then(setAllCourses).catch(() => setAllCourses([])); }, []);
  const [problems, setProblems] = useState<Partial<Record<keyof PayDetailsInput, string>>>({});
  const [managerSearch, setManagerSearch] = useState("");
  const [managers, setManagers] = useState<StaffListRow[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const patch = (next: Partial<PayDetailsForm>) => setForm((f) => ({ ...f, ...next }));

  useEffect(() => {
    let live = true;
    const timer = window.setTimeout(() => {
      void adminListStaff(["active"], managerSearch, 25, 0).then((data) => { if (live) setManagers(data.rows.filter((m) => m.id !== profileId)); }, () => { if (live) setManagers([]); });
    }, 200);
    return () => { live = false; window.clearTimeout(timer); };
  }, [managerSearch, profileId]);

  const save = async () => {
    const found = payDetailsProblems(form);
    setProblems(found);
    if (Object.keys(found).length) { setError("Check the highlighted fields."); return; }
    setBusy(true); setError("");
    try { onSaved(await adminSavePayDetails(profileId, { ...form, jobTitle: form.jobTitle.trim(), rate: form.rate.trim(), hoursPerWeek: form.hoursPerWeek.trim() })); }
    catch (err) { setError(err instanceof Error ? err.message : "The pay details could not be saved."); }
    finally { setBusy(false); }
  };

  const currentManager = e?.managerId && !managers.some((m) => m.id === e.managerId) ? { id: e.managerId, name: e.managerName ?? "Current manager" } : null;
  const problem = (key: keyof PayDetailsInput) => (problems[key] ? <p className="mt-1 text-xs text-primary-700" role="alert" data-testid={`pay-problem-${key}`}>{problems[key]}</p> : null);
  const hourly = form.payBasis === "hourly";

  return (
    <Modal closable={!busy} open width="max-w-2xl" title="Offer details" onClose={() => { if (!busy) onClose(); }}
      footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy} onClick={() => void save()} data-testid="pay-details-save">{busy ? "Saving…" : "Save pay details"}</Button></>}>
      <div className="space-y-4" data-testid="pay-details-dialog">
        <p className="text-sm text-foreground-700">These details fill the offer letter (Full time or Part time letter by job type; company details come from Website settings) and set the person up for payroll. Nothing is sent when you save: the offer goes once their documents are approved.</p>
        <div className="grid gap-3 sm:grid-cols-2">
          <div><Field label="Position (job title)" required><TextInput maxLength={150} value={form.jobTitle} onChange={(ev) => patch({ jobTitle: ev.target.value })} aria-invalid={Boolean(problems.jobTitle)} data-testid="pay-job-title" /></Field>{problem("jobTitle")}</div>
          <div><Field label="Job type" required><Select value={form.employmentType} onChange={(ev) => patch({ employmentType: ev.target.value as PayDetailsForm["employmentType"] })} aria-invalid={Boolean(problems.employmentType)} data-testid="pay-employment-type">
            <option value="">Choose…</option>{typeOptions(STAFF_EMPLOYMENT_TYPES, form.employmentType).map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t as keyof typeof EMPLOYMENT_TYPE_LABEL] ?? t}</option>)}
          </Select></Field>{problem("employmentType")}</div>
          <div><Field label="Work location" required hint={current.locations.length === 0 ? "No locations yet: add one under HRMS › Locations." : undefined}>
            <Select value={form.locationId} onChange={(ev) => patch({ locationId: ev.target.value })} aria-invalid={Boolean(problems.locationId)} data-testid="pay-location">
              <option value="">Choose…</option>{current.locations.filter((l) => l.isActive || l.id === form.locationId).map((l) => <option key={l.id} value={l.id}>{l.name}</option>)}
            </Select></Field>{problem("locationId")}</div>
          <div><Field label="Start date" required><TextInput type="date" value={form.startDate} onChange={(ev) => patch({ startDate: ev.target.value })} aria-invalid={Boolean(problems.startDate)} data-testid="pay-start-date" /></Field>{problem("startDate")}</div>
          <div><Field label="Pay type (schedule)" required hint="Fortnightly or monthly: the pay cycle this person is paid on."><Select value={form.payScheduleId} onChange={(ev) => patch({ payScheduleId: ev.target.value })} aria-invalid={Boolean(problems.payScheduleId)} data-testid="pay-schedule">
            <option value="">Choose…</option>{current.schedules.map((s) => <option key={s.id} value={s.id}>{s.name} ({s.frequency})</option>)}
          </Select></Field>{problem("payScheduleId")}</div>
          <div><Field label="Pay basis" required><Select value={form.payBasis} onChange={(ev) => patch({ payBasis: ev.target.value as PayDetailsForm["payBasis"] })} aria-invalid={Boolean(problems.payBasis)} data-testid="pay-basis">
            <option value="">Choose…</option><option value="hourly">Hourly</option><option value="salary">Annual salary</option>
          </Select></Field>{problem("payBasis")}</div>
          <div><Field label={hourly ? "Hourly rate (AUD)" : form.payBasis === "salary" ? "Annual salary (AUD)" : "Pay rate (AUD)"} required>
            <TextInput inputMode="decimal" placeholder={hourly ? "38.50" : "85000"} value={form.rate} onChange={(ev) => patch({ rate: ev.target.value })} aria-invalid={Boolean(problems.rate)} data-testid="pay-rate" />
          </Field>{problem("rate")}</div>
          <div><Field label="Hours per week" required={form.employmentType !== "contract"} hint={form.employmentType === "contract" ? "Optional for a contract." : undefined}>
            <TextInput inputMode="decimal" placeholder="38" value={form.hoursPerWeek} onChange={(ev) => patch({ hoursPerWeek: ev.target.value })} aria-invalid={Boolean(problems.hoursPerWeek)} data-testid="pay-hours" />
          </Field>{problem("hoursPerWeek")}</div>
          <Field label="Department"><TextInput maxLength={120} value={form.department} onChange={(ev) => patch({ department: ev.target.value })} data-testid="pay-department" /></Field>
          <Field label="Award (optional)"><TextInput maxLength={150} value={form.award} onChange={(ev) => patch({ award: ev.target.value })} /></Field>
          <Field label="Find a reporting manager" hint="Active employees only."><TextInput placeholder="Search by name or email" value={managerSearch} onChange={(ev) => setManagerSearch(ev.target.value)} /></Field>
          <Field label="Reporting manager"><Select value={form.managerId} onChange={(ev) => patch({ managerId: ev.target.value })} data-testid="pay-manager">
            <option value="">No manager assigned</option>
            {currentManager ? <option value={currentManager.id}>{currentManager.name}</option> : null}
            {managers.map((m) => <option key={m.id} value={m.id}>{m.name || m.email}</option>)}
          </Select></Field>
          <div className="sm:col-span-2" data-testid="pay-courses"><Field label="Courses they teach" hint="Optional. They are listed as this course's trainers.">
            <CoursesMultiSelect courses={allCourses} value={form.courseIds ?? []} onChange={(ids) => patch({ courseIds: ids })} disabled={busy}
              suggested={(taught ?? []).filter((c) => c.status === "suggested").map((c) => c.courseId)} /></Field></div>
          <Field label="Xero employee id" hint="Needed for the Xero export; you can add it later."><TextInput maxLength={80} value={form.xeroEmployeeId} onChange={(ev) => patch({ xeroEmployeeId: ev.target.value })} data-testid="pay-xero" /></Field>
        </div>
        {current.schedules.length === 0 ? <p className={ALERT}>There is no active pay schedule yet. Add one under HRMS › Pay Schedules first.</p> : null}
        {current.locations.length === 0 ? <p className={ALERT}>There is no work location yet. <Link to={STAFF_LOCATIONS_PATH} className="font-semibold underline">Add one under HRMS › Locations</Link> first.</p> : null}
        {error ? <p role="alert" className={ALERT} data-testid="pay-details-error">{error}</p> : null}
      </div>
    </Modal>
  );
}
