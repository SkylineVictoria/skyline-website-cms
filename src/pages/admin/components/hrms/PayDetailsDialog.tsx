import { useEffect, useState } from "react";
import { Modal } from "@/components/hr/HrDrawer";
import { ALERT } from "@/components/hr/HrUi";
import { Link } from "react-router-dom";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { EMPLOYMENT_TYPE_LABEL, OFFER_EMPLOYMENT_TYPES, typeOptions } from "@/lib/jobs";
import { STAFF_LOCATIONS_PATH } from "@/pages/admin/lib/staffRoutes";
import { adminSavePayDetails, staffAdminActions, StaffAdminError, type OnboardingPayDetails, type PayDetailsForm, type StaffAdminResult, type StaffOnboarding } from "@/lib/staffApi";
import { offerLetterContext } from "@/lib/hrTemplatesApi";
import { offerTemplateFor, usePdfUrl } from "@/pages/admin/components/hrms/offerLetterPick";
import { DepartmentPick, TitlePick } from "./JobPicks";
import { payDetailsProblems, weeklyHoursRequired, type PayDetailsInput } from "@/lib/staffStatus";

// OFFER-DETAILS-TRIM (owner 2026-12-09: "remove reporting manager, department, award, find reporting manager, Xero employee id; remove work
// location since it is fixed, always use the SLIT address; hours per week is not needed"): the work location is the RTO's own (the active HR
// location, shown as text); department, award, manager and Xero id are not asked (saved values are kept); hours per week shows only when the
// rule hrms.staff_weekly_hours_required needs it for the job type.
// HR-JOB-FORM-TIDY (owner 2026-12-30): the department is asked again, from the one list of HR settings, and fills in the work location, which can be changed.
// rule-policy: technical offer-details-trim 2026-12-09 owner (OFFER-DETAILS-TRIM): fewer fields on the offer details; the database checks are unchanged. No configurable value.
const fixedLocation = (c: OnboardingPayDetails) => c.locations.find((l) => l.isActive) ?? null;

/**
 * "Add pay details" (after every required document is approved, before the offer): position, employment type, start date, pay
 * basis and rate, pay schedule, hours per week when the rule needs it, and the courses they teach. Everything is
 * checked here and again by hr_admin_onboarding_pay_save; the values fill the offer letter.
 */
export default function PayDetailsDialog({ profileId, current, onClose, onSaved, onSaveAndSend, onSent, position, inline }: {
  profileId: string; current: OnboardingPayDetails; courses?: StaffOnboarding["courses"]; onClose: () => void; onSaved: (next: StaffOnboarding) => void;
  /** SAVE-AND-SEND (owner 2026-12-09): a second button that saves and then sends the offer letter. */
  onSaveAndSend?: (next: StaffOnboarding) => void;
  /** OFFER-PREVIEW-INLINE: preview the letter and send it from this form (no second drawer). */
  onSent?: (next: StaffOnboarding, result: StaffAdminResult, message: string) => void;
  /** OFFER-DETAILS-INLINE (owner 2026-12-09: "we already defined the role, don't ask it again; work location is constant; only ask what the
   *  admin needs to pick; no sub-drawer"): the position comes from the role picked at Add employee (not asked when given), and `inline`
   *  shows the form in the employee page instead of a drawer on top of it. */
  position?: string; inline?: boolean;
}) {
  const e = current.employment;
  const p = current.pay;
  const [form, setForm] = useState<PayDetailsForm>({
    jobTitle: e?.jobTitle || position || "", departmentId: e?.departmentId ?? "", employmentType: e?.employmentType === "casual" ? "" : (e?.employmentType ?? ""), startDate: e?.joiningDate ?? "",
    locationId: e?.locationId || fixedLocation(current)?.id || "", managerId: e?.managerId ?? "", payBasis: p.payBasis ?? "", rate: p.rate === null || p.rate === undefined ? "" : String(p.rate),
    // PAY-FORTNIGHTLY-DEFAULT (owner 2026-12-22, "fortnighty should be default"): a new offer starts on the fortnightly schedule; Monthly stays a choice.
    // rule-policy: technical pay-fortnightly-default 2026-12-22 owner (PAY-FORTNIGHTLY-DEFAULT): preselected choice only; the admin can change it; no configurable value.
    payScheduleId: p.payScheduleId ?? current.schedules.find((s) => s.frequency === "fortnightly")?.id ?? "", hoursPerWeek: p.ordinaryHoursWeek === null || p.ordinaryHoursWeek === undefined ? "" : String(p.ordinaryHoursWeek),
    award: p.award ?? "",
    // OFFER-NO-COURSES (owner 2026-12-21): the offer no longer sets the courses they teach (they will come from the trainer's USI);
    // no courseIds is sent, so the saved courses stay as they are.
  });
  const [problems, setProblems] = useState<Partial<Record<keyof PayDetailsInput, string>>>({});
  const [error, setError] = useState(""), [filled, setFilled] = useState("");
  const [busy, setBusy] = useState(false);
  // Owner 2026-12-09: a field's error goes away as soon as it is filled in.
  const patch = (next: Partial<PayDetailsForm>) => setForm((f) => {
    const merged = { ...f, ...next };
    setProblems((prev) => (Object.keys(prev).length ? payDetailsProblems(merged) : prev));
    return merged;
  });


  // OFFER-PREVIEW-INLINE (owner 2026-12-09: "add preview so admin can see the offer and save and send from here"): Preview saves the
  // details and shows the letter PDF under the form, made by the server exactly as it will be sent; Save and send offer saves, makes the
  // letter and emails it with the sign-in link, all from this form.
  // rule-policy: technical offer-preview-inline 2026-12-09 owner (OFFER-PREVIEW-INLINE): preview and send on the offer details form; the server checks are unchanged. No configurable value.
  const [pdf, setPdf] = useState<string | null>(null);
  const [previewOf, setPreviewOf] = useState("");
  const [showing, setShowing] = useState(false);
  const pdfUrl = usePdfUrl(pdf);
  const [stage, setStage] = useState("");
  const clean = () => ({ ...form, jobTitle: form.jobTitle.trim(), rate: form.rate.trim(), hoursPerWeek: form.hoursPerWeek.trim() });
  const failText = (err: unknown, fallback: string) => err instanceof StaffAdminError
    ? `${err.message}${err.result.unsupported ? ` Found: “${err.result.unsupported}”.` : ""}` : err instanceof Error ? err.message : fallback;
  const letterFor = async () => {
    const context = await offerLetterContext(profileId);
    if (context.problem) throw new Error(context.problem);
    const id = offerTemplateFor(context.templates, form.employmentType);
    if (!id) throw new Error("There is no offer letter template for this job type. Add one under Signing › Templates.");
    return id;
  };
  const preview = async () => {
    const found = payDetailsProblems(form);
    setProblems(found);
    if (Object.keys(found).length) { setError("Check the highlighted fields."); return; }
    setBusy(true); setError("");
    try {
      setStage("Saving…"); await adminSavePayDetails(profileId, clean());
      setStage("Making the preview…");
      const result = await staffAdminActions.previewOffer(profileId, await letterFor(), null);
      setPdf(result.pdfBase64 ?? null); setPreviewOf(JSON.stringify(form)); setShowing(true);
    } catch (err) { setError(failText(err, "The preview could not be made.")); }
    finally { setBusy(false); setStage(""); }
  };
  const saveAndSend = async () => {
    const found = payDetailsProblems(form);
    setProblems(found);
    if (Object.keys(found).length || !onSent) { setError("Check the highlighted fields."); return; }
    setBusy(true); setError("");
    try {
      setStage("Saving…"); const next = await adminSavePayDetails(profileId, clean());
      const id = await letterFor();
      setStage("Making the letter…"); await staffAdminActions.generateOffer(profileId, id, null);
      setStage("Sending…"); const result = await staffAdminActions.sendOfferWithLogin(profileId, null);
      onSent(next, result, result.link ? "Email is switched off: copy the sign-in link from the window and send it yourself."
        : result.needsPassword === false ? "The offer was emailed. This person already has a login, so they sign in with their existing password."
          : "The offer letter was emailed with the person's sign-in link.");
    } catch (err) { setError(failText(err, "The offer could not be sent.")); }
    finally { setBusy(false); setStage(""); }
  };

  const save = async (andSend = false) => {
    const found = payDetailsProblems(form);
    setProblems(found);
    if (Object.keys(found).length) { setError("Check the highlighted fields."); return; }
    setBusy(true); setError("");
    try { const done = andSend && onSaveAndSend ? onSaveAndSend : onSaved; done(await adminSavePayDetails(profileId, { ...form, jobTitle: form.jobTitle.trim(), rate: form.rate.trim(), hoursPerWeek: form.hoursPerWeek.trim() })); }
    catch (err) { setError(err instanceof Error ? err.message : "The pay details could not be saved."); }
    finally { setBusy(false); }
  };

  // Owner 2026-12-09: the save buttons stay greyed out until every required field is filled.
  const incomplete = Object.keys(payDetailsProblems(form)).length > 0;
  const problem = (key: keyof PayDetailsInput) => (problems[key] ? <p className="mt-1 text-xs text-foreground-950" role="alert" data-testid={`pay-problem-${key}`}>{problems[key]}</p> : null);
  const hourly = form.payBasis === "hourly";

  const footer = <><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button variant={onSaveAndSend || onSent ? "outline" : undefined} disabled={busy || incomplete} title={incomplete ? "Fill in every field marked * first." : undefined} onClick={() => void save()} data-testid="pay-details-save">{busy && !onSent ? "Saving…" : onSaveAndSend || onSent ? "Save only" : "Save pay details"}</Button>
        {onSent ? <Button variant="outline" icon="ri-eye-line" disabled={busy || incomplete} title={incomplete ? "Fill in every field marked * first." : undefined} onClick={() => void preview()} data-testid="pay-details-preview">{stage === "Making the preview…" ? stage : "Preview offer"}</Button> : null}
        {onSent ? <Button icon="ri-send-plane-line" disabled={busy || incomplete} title={incomplete ? "Fill in every field marked * first." : undefined} onClick={() => void saveAndSend()} data-testid="pay-details-save-send">{stage && stage !== "Making the preview…" ? stage : "Save and send offer"}</Button>
          : onSaveAndSend ? <Button icon="ri-send-plane-line" disabled={busy || incomplete} title={incomplete ? "Fill in every field marked * first." : undefined} onClick={() => void save(true)} data-testid="pay-details-save-send">{busy ? "Saving…" : "Save and send offer"}</Button> : null}</>;
  const body = <>
      <div className="space-y-4" data-testid="pay-details-dialog">
        {/* // rule-policy: technical job-types-au 2026-12-22 owner (JOB-TYPES-AU): display / design data; no configurable value. */}
        <p className="text-sm text-foreground-700">These details fill the offer letter (the Full-time or Part-time contract letter by job type; company details come from Website settings) and set the person up for payroll. {onSent ? <>Preview offer shows the letter exactly as they will receive it; Save and send offer emails it with their sign-in link.</> : <>Nothing is sent when you save: the offer goes once their documents are approved.</>}</p>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {position && !e?.jobTitle ? null : <div><TitlePick label="Position (job title)" required value={form.jobTitle} onChange={(jobTitle) => patch({ jobTitle })} disabled={busy} invalid={Boolean(problems.jobTitle)} testId="pay-job-title" />{problem("jobTitle")}</div>}
          <DepartmentPick value={form.departmentId} hint={e?.departmentId ? undefined : e?.department} disabled={busy} problem={problems.departmentId} testId="pay-department"
            onChange={(d) => { patch({ departmentId: d.id, ...(d.locationId ? { locationId: d.locationId } : {}) }); setFilled(d.locationId ? d.division : ""); }} />
          {/* // rule-policy: technical multi-tenant 2026-12-31 owner (MULTI-TENANT): a hint while no work location exists; no configurable value. */}
          <div><Field label="Work location" required hint={current.locations.length === 0 ? "No locations yet: add one under HR › Locations." : filled ? `Filled in from ${filled}. You can change it.` : undefined}><Select value={form.locationId} onChange={(ev) => { patch({ locationId: ev.target.value }); setFilled(""); }} aria-invalid={Boolean(problems.locationId)} data-testid="pay-location">
            <option value="">Choose…</option>{current.locations.filter((l) => l.isActive || l.id === form.locationId).map((l) => <option key={l.id} value={l.id}>{l.name}{l.isActive ? "" : " (inactive)"}</option>)}
          </Select></Field>{problem("locationId")}</div>
          <div><Field label="Job type" required><Select value={form.employmentType} onChange={(ev) => patch({ employmentType: ev.target.value as PayDetailsForm["employmentType"] })} aria-invalid={Boolean(problems.employmentType)} data-testid="pay-employment-type">
            <option value="">Choose…</option>{typeOptions(OFFER_EMPLOYMENT_TYPES, form.employmentType).map((t) => <option key={t} value={t}>{EMPLOYMENT_TYPE_LABEL[t as keyof typeof EMPLOYMENT_TYPE_LABEL] ?? t}</option>)}
          </Select></Field>{problem("employmentType")}</div>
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
          {weeklyHoursRequired(form.employmentType) ? <div><Field label="Hours per week" required>
            <TextInput inputMode="decimal" placeholder="38" value={form.hoursPerWeek} onChange={(ev) => patch({ hoursPerWeek: ev.target.value })} aria-invalid={Boolean(problems.hoursPerWeek)} data-testid="pay-hours" />
          </Field>{problem("hoursPerWeek")}</div> : null}
        </div>
        {current.schedules.length === 0 ? <p className={ALERT}>There is no active pay schedule yet. Add one under HR settings › Pay schedule first.</p> : null}
        {current.locations.length === 0 ? <p className={ALERT}>There is no work location yet. <Link to={STAFF_LOCATIONS_PATH} className="font-semibold underline">Add one under HR › Locations</Link> first.</p> : null}
        {error ? <p role="alert" className={ALERT} data-testid="pay-details-error">{error}</p> : null}
      </div>
</>;
  // OFFER-BUTTONS-TOP (owner 2026-12-09: "move Save and send offer to the top"): inline, the buttons sit in the form's title row, which
  // stays at the top of the panel while the form scrolls.
  if (inline) return <section className="mb-4 rounded-xl border-2 border-primary-200 bg-background-50 px-4 pb-4 shadow-sm" data-testid="pay-details-inline" aria-label="Offer details">
    <div className="sticky top-0 z-10 -mx-4 mb-3 flex flex-wrap items-center justify-between gap-2 rounded-t-xl border-b border-background-200 bg-background-50/95 px-4 py-3 backdrop-blur">
      <h2 className="text-base font-semibold text-foreground-950">Offer details</h2>
      <div className="flex flex-wrap gap-2">{footer}</div>
    </div>
    {body}
  {onSent ? <Modal open={showing && Boolean(pdfUrl)} title="Offer letter preview" onClose={() => setShowing(false)}
      footer={<div className="flex flex-wrap justify-end gap-2"><Button variant="outline" disabled={busy} onClick={() => setShowing(false)}>Back to the details</Button>
        <Button icon="ri-send-plane-line" disabled={busy || incomplete || previewOf !== JSON.stringify(form)} onClick={() => void saveAndSend()} data-testid="pay-offer-preview-send">{stage && stage !== "Making the preview…" ? stage : "Send offer"}</Button></div>}>
      <div className="space-y-2" data-testid="pay-offer-preview">
        <p className="text-sm text-foreground-700">This is the letter they will receive, with their sign-in link in the email. <a href={pdfUrl} target="_blank" rel="noreferrer" className="font-semibold text-foreground-950 underline">Open in a new tab</a></p>
        {error ? <p role="alert" className={ALERT}>{error}</p> : null}
        <iframe title="Offer letter preview" src={pdfUrl} className="h-[75vh] w-full rounded-md border border-background-200" />
      </div>
    </Modal> : null}
  </section>;
  return (
    <Modal closable={!busy} open width="max-w-2xl" title="Offer details" onClose={() => { if (!busy) onClose(); }} footer={footer}>
      {body}
    </Modal>
  );
}
