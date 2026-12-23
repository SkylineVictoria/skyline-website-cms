// MULTI-COURSE MC-6 (owner 2026-12-23): Student page > Qualifications > Add another course (Admin / RTO Manager).
// Course, CoE / VoE / Domestic, Intake, agency and agent (or Direct), note. No application form, induction, application fee or email.
// The summary (what it waits for, dates and gap, material fee and when due, commission, blocks and warnings) shows before saving.
// rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
import { useEffect, useMemo, useState } from "react";
import { Button, Modal } from "@/pages/admin/components/ui";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { addCourse, addCourseOptions, addCoursePreview, formatQualificationDate, type AddCourseInput, type AddCourseOptions, type AddCoursePreview } from "@/lib/qualification";

const INPUT = "w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm";
const LABEL = "mb-1 block text-xs font-medium text-foreground-600";
const KINDS = [{ id: "coe", label: "CoE (international)" }, { id: "voe", label: "VoE" }, { id: "domestic", label: "Domestic" }] as const;

export default function AddCourseDrawer({ studentId, onClose, onDone }: { studentId: string; onClose: () => void; onDone: (enrolmentId: string) => void }) {
  const [options, setOptions] = useState<AddCourseOptions | null>(null);
  const [courseId, setCourseId] = useState("");
  const [kind, setKind] = useState<AddCourseInput["kind"]>("coe");
  const [intakeId, setIntakeId] = useState("");
  const [agencyId, setAgencyId] = useState("");
  const [agentId, setAgentId] = useState("");
  const [note, setNote] = useState("");
  const [preview, setPreview] = useState<AddCoursePreview | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  useEffect(() => { void addCourseOptions(studentId).then(setOptions, (e) => setError(e instanceof Error ? e.message : String(e))); }, [studentId]);

  const course = options?.courses.find((c) => c.id === courseId) ?? null;
  const intakes = useMemo(() => (course?.intakes ?? []).filter((i) => i.load === (kind === "coe" ? "coe" : "voe")), [course, kind]);
  const agency = options?.agencies.find((a) => a.id === agencyId) ?? null;
  const input: AddCourseInput | null = courseId && intakeId && agencyId
    ? { studentId, courseId, kind, intakeId, agencyId: agency?.direct ? null : agencyId, agentId: agency?.direct ? null : agentId || null, note } : null;
  const key = input ? [input.courseId, input.kind, input.intakeId, input.agencyId, input.agentId].join("|") : "";

  useEffect(() => {
    if (!input) { setPreview(null); return; }
    let live = true;
    setError("");
    void addCoursePreview(input).then((p) => { if (live) setPreview(p); }, (e) => { if (live) { setPreview(null); setError(e instanceof Error ? e.message : String(e)); } });
    return () => { live = false; };
    // the summary follows the chosen values only (not the note)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key]);

  const save = async () => {
    if (!input || !preview?.canSave) return;
    setBusy(true); setError("");
    // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value.
    try { const r = await addCourse(input); onDone(r.enrolmentId); } catch (e) { setError(e instanceof Error ? e.message : String(e)); setBusy(false); }
  };

  return (
    <Modal open title="Add another course" onClose={onClose}
      footer={<><Button variant="outline" onClick={onClose} disabled={busy}>Cancel</Button>
        <Button onClick={() => void save()} disabled={busy || !preview?.canSave} data-testid="add-course-save">{busy ? "Adding…" : "Add course"}</Button></>}>
      <p className="mb-3 text-sm text-foreground-700">The new course is Tentative and waits for the course before it. No application form, induction, application fee or email.</p>
      <div className="space-y-3" data-testid="add-course-form">
        <div>
          <label className={LABEL} htmlFor="add-course-course">Course</label>
          <SearchableSelect id="add-course-course" className={INPUT} value={courseId} onChange={(e) => { setCourseId(e.target.value); setIntakeId(""); }} data-testid="add-course-course">
            <option value="">Choose a course</option>
            {(options?.courses ?? []).map((c) => <option key={c.id} value={c.id}>{c.code} {c.name}{c.level ? ` (${c.level})` : ""}</option>)}
          </SearchableSelect>
        </div>
        <fieldset>
          <legend className={LABEL}>Enrolment</legend>
          <div className="flex flex-wrap gap-2" role="radiogroup">
            {KINDS.map((k) => <label key={k.id} className={`cursor-pointer rounded-full border px-3 py-1 text-sm ${kind === k.id ? "border-primary-500 bg-primary-50 text-primary-800" : "border-background-300 text-foreground-700"}`}>
              <input type="radio" name="add-course-kind" className="sr-only" value={k.id} checked={kind === k.id} onChange={() => { setKind(k.id); setIntakeId(""); }} data-testid={`add-course-kind-${k.id}`} />{k.label}</label>)}
          </div>
        </fieldset>
        <div>
          <label className={LABEL} htmlFor="add-course-intake">Intake</label>
          <SearchableSelect id="add-course-intake" className={INPUT} value={intakeId} onChange={(e) => setIntakeId(e.target.value)} disabled={!course} data-testid="add-course-intake">
            <option value="">{course ? (intakes.length ? "Choose an intake" : "No intake of this kind ahead") : "Choose the course first"}</option>
            {intakes.map((i) => <option key={i.id} value={i.id}>{i.label} · {formatQualificationDate(i.start)}{i.end ? ` to ${formatQualificationDate(i.end)}` : ""}</option>)}
          </SearchableSelect>
        </div>
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="add-course-agency">Agency</label>
            <SearchableSelect id="add-course-agency" className={INPUT} value={agencyId} onChange={(e) => { setAgencyId(e.target.value); setAgentId(""); }} data-testid="add-course-agency">
              <option value="">Choose the agency or Direct</option>
              {(options?.agencies ?? []).map((a) => <option key={a.id} value={a.id}>{a.direct ? "Direct (no agency)" : a.name}{!a.direct && !a.agreementInForce ? " · no agreement in force" : ""}</option>)}
            </SearchableSelect>
          </div>
          <div>
            <label className={LABEL} htmlFor="add-course-agent">Agent</label>
            <SearchableSelect id="add-course-agent" className={INPUT} value={agentId} onChange={(e) => setAgentId(e.target.value)} disabled={!agency || agency.direct} data-testid="add-course-agent">
              <option value="">{agency && !agency.direct ? "No agent" : "—"}</option>
              {(agency && !agency.direct ? agency.agents : []).map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
            </SearchableSelect>
          </div>
        </div>
        <div>
          <label className={LABEL} htmlFor="add-course-note">Note (optional)</label>
          {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
          <textarea id="add-course-note" rows={2} maxLength={1000} className={INPUT} value={note} onChange={(e) => setNote(e.target.value)} data-testid="add-course-note" />
        </div>
      </div>

      {preview ? <section className="mt-4 space-y-2 rounded-md border border-background-200 bg-background-50 p-3 text-sm" data-testid="add-course-summary" aria-label="Summary before saving">
        <p className="font-semibold text-foreground-900">{preview.course.code} {preview.course.name} · {preview.kind} · Tentative</p>
        <dl className="grid grid-cols-[auto,1fr] gap-x-3 gap-y-1">
          <dt className="text-foreground-600">Waits for</dt>
          {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
          <dd data-testid="add-course-waits">{preview.waitsFor ? <>{preview.waitsFor.code}{preview.waitsFor.name ? ` ${preview.waitsFor.name}` : ""} ({preview.waitsFor.statusLabel}{preview.waitsFor.end ? `, ends ${formatQualificationDate(preview.waitsFor.end)}` : ""}): starts once it is completed and paid, by an Admin</> : "—"}</dd>
          <dt className="text-foreground-600">Intake</dt>
          <dd>{preview.intake.label}: {formatQualificationDate(preview.intake.start)}{preview.intake.end ? ` to ${formatQualificationDate(preview.intake.end)}` : ""}</dd>
          <dt className="text-foreground-600">Gap</dt>
          {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
          <dd data-testid="add-course-gap">{preview.gapDays == null ? "—" : preview.gapDays === 0 ? "None: it starts the day after" : `${preview.gapDays} day${preview.gapDays === 1 ? "" : "s"} between the courses`}</dd>
          <dt className="text-foreground-600">Material fee</dt>
          <dd data-testid="add-course-fee">{preview.materialFee.due}</dd>
          {/* // rule-policy: technical multi-course 2026-12-23 owner (MC-6): Add another course (blocks, warnings, cancel, agency files); no configurable value. */}
          <dt className="text-foreground-600">Commission</dt>
          <dd data-testid="add-course-commission">{preview.commission.text}</dd>
          <dt className="text-foreground-600">Email</dt>
          <dd>{preview.email}</dd>
        </dl>
        {preview.blocks.length ? <ul role="alert" className="list-disc rounded-md bg-red-50 py-2 pl-6 pr-3 text-xs text-red-800" data-testid="add-course-blocks">
          {preview.blocks.map((b) => <li key={b}>{b}</li>)}</ul> : null}
        {preview.warnings.length ? <ul className="list-disc rounded-md bg-amber-50 py-2 pl-6 pr-3 text-xs text-amber-900" data-testid="add-course-warnings">
          {preview.warnings.map((w) => <li key={w}>{w}</li>)}</ul> : null}
      </section> : null}
      {error ? <p role="alert" className="mt-2 text-sm text-red-700">{error}</p> : null}
    </Modal>
  );
}
