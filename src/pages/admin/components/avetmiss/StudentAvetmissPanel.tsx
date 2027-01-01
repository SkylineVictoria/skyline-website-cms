import { rtoZone } from "@/lib/brandText";
import { useDataChanged } from "@/lib/liveData";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { qualificationLabel } from "@/lib/qualification";
import { useCallback, useEffect, useState } from "react";
import { Badge, Button, Card } from "@/pages/admin/components/ui";
import { useToast } from "@/pages/admin/components/toastContext";
import { supabase } from "@/pages/admin/lib/supabase";
import { avetmissLabel, avetmissOptions, useAvetmissCodes, type AvetmissCodeSet, type AvetmissCodes } from "@/lib/avetmissCodes";
import { usiState, type UsiState } from "@/lib/usi";
import { DisabilityTypesInput, PriorEducationInput } from "./AvetmissInputs";
import { parseCodeList, parsePriorEducation, priorEducationProblem, SCHOOL_YEAR_NOT_STATED, schoolYearProblem, type PriorEducationRow } from "./avetmissValues";
import { dbErrorText, userErrorMessage } from "@/lib/dbErrors";

/**
 * AVETMISS-UI (2026-11-25, owner): a student's AVETMISS details on the CMS student page. Every code field with its label, missing
 * values marked, and staff can fix them inline:
 *  - enrollment_students code columns (the trigger only derives them from details when details change),
 *  - student_disabilities (types, when the disability flag is Yes) and student_prior_education (rows, when the flag is Yes),
 *  - intake_enrolments.study_reason_code / funding_source_code per enrolment,
 *  - the USI and its last check (usi_state of the latest application).
 * Answers given in the application wizard but not saved to the student yet (an agent cannot write these tables) are shown as
 * "From the application, not saved yet" with Save.
 * Every save goes through student_avetmiss_save (STUDENT-AVETMISS-SAVE, 2026-12-05), one audit row per changed field.
 */
type Student = {
  id: string; student_number: string | null; sex_code: string | null; birth_country_code: string | null; home_language_code: string | null;
  english_proficiency_code: string | null; indigenous_status_code: string | null; school_level_code: string | null; school_level_year: string | null;
  labour_force_code: string | null; disability_flag: string | null; prior_education_flag: string | null; at_school_flag: string | null;
  date_of_birth: string | null;
};
type Enrolment = { id: string; status: string; study_reason_code: string | null; funding_source_code: string | null; intakeName: string; course: string };
type AppValues = Record<string, unknown>;

// rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the panel's audited save and school-year choice; fixed, no configurable value.
const STUDENT_COLUMNS = "id, student_number, sex_code, birth_country_code, home_language_code, english_proficiency_code, indigenous_status_code, school_level_code, school_level_year, labour_force_code, disability_flag, prior_education_flag, at_school_flag, date_of_birth";
const ENGLISH_ONLY = "1201";

/** Coded fields on the student record: column, label, code set (or a pattern for free codes without a code list). */
type CodeColumn = Exclude<keyof Student, "id" | "student_number" | "date_of_birth">;
const FIELDS: Array<{ column: CodeColumn; label: string; set?: AvetmissCodeSet; pattern?: RegExp; hint?: string; when?: (s: Student) => boolean }> = [
  { column: "sex_code", label: "Sex", set: "sex" },
  { column: "indigenous_status_code", label: "Indigenous status", set: "indigenous_status" },
  { column: "labour_force_code", label: "Labour force status", set: "labour_force" },
  { column: "school_level_code", label: "Highest school level completed", set: "school_level" },
  { column: "school_level_year", label: "Year school level completed", pattern: /^(\d{4}|@@@@)$/, hint: "4 digits, e.g. 2018" },
  { column: "at_school_flag", label: "Still at school", set: "flag" },
  { column: "home_language_code", label: "Language spoken at home (ASCL code)", pattern: /^\d{4}$/, hint: "4 digits, 1201 = English only" },
  { column: "english_proficiency_code", label: "English proficiency", set: "english_proficiency", when: (s) => Boolean(s.home_language_code) && s.home_language_code !== ENGLISH_ONLY },
  { column: "birth_country_code", label: "Country of birth (SACC code)", pattern: /^(\d{4}|@@@@)$/, hint: "4 digits, e.g. 1101 = Australia" },
  { column: "disability_flag", label: "Disability", set: "flag" },
  { column: "prior_education_flag", label: "Prior educational achievement", set: "flag" },
];

const missingBadge = <span className="ml-2 rounded border border-amber-300 bg-amber-50 px-1.5 py-0.5 text-2xs font-semibold uppercase text-amber-900">Missing</span>;
const BOX = "rounded-md border border-background-300 bg-background-50 px-2 py-1 text-sm text-foreground-900 focus:border-primary-500 focus:outline-none";

export default function StudentAvetmissPanel({ studentId, onSaved }: { studentId: string; /** ENROL-IN-BATCH: told after every save (the Enrol in batch dialog checks again). */ onSaved?: () => void }) {
  const { codes, error: codesError } = useAvetmissCodes();
  const { push } = useToast();
  const [student, setStudent] = useState<Student | null>(null);
  const [disabilities, setDisabilities] = useState<string[]>([]);
  const [prior, setPrior] = useState<PriorEducationRow[]>([]);
  const [enrolments, setEnrolments] = useState<Enrolment[]>([]);
  const [app, setApp] = useState<{ id: string; reference: string | null; values: AppValues } | null>(null);
  const [usi, setUsi] = useState<UsiState | null>(null);
  // STUDENT-STUDY-REASON (owner 2026-12-01: "add study reason in the student page"): the student's main study reason (student record's details).
  const [mainReason, setMainReason] = useState<string>("");
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  const [editing, setEditing] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [typesDraft, setTypesDraft] = useState<string[] | null>(null);
  const [priorDraft, setPriorDraft] = useState<PriorEducationRow[] | null>(null);

  const load = useCallback(async () => {
    setError("");
    const [s, d, p, e, a, sd] = await Promise.all([
      supabase.from("enrollment_students").select(STUDENT_COLUMNS).eq("id", studentId).maybeSingle(),
      supabase.from("student_disabilities").select("disability_type_code").eq("student_id", studentId),
      supabase.from("student_prior_education").select("prior_education_code, recognition_code, qualification_name").eq("student_id", studentId).order("created_at"),
      supabase.from("intake_enrolments").select("id, status, study_reason_code, funding_source_code, intake:course_intakes(name, label, start_date, course:cms_courses(code, name))").eq("student_id", studentId),
      // rule-policy: technical student-page-fixes 2026-11-29 owner (CONTINUOUS-ENROLMENT 6.4): only the columns the browser may read; fixed, no configurable value.
      supabase.from("enrollment_applications").select("id, reference").eq("student_id", studentId).order("updated_at", { ascending: false }).limit(1),
      // STUDENT-OWNS-ANSWERS: the student's own answers live on the student record (details); the application keeps only its own.
      supabase.from("enrollment_students").select("details").eq("id", studentId).maybeSingle(),
    ]);
    const failed = [s, d, p, e, a, sd].find((r) => r.error);
    if (failed?.error) { setError(failed.error.message); return; }
    setStudent((s.data as Student | null) ?? null);
    setMainReason(String(((sd.data as { details?: Record<string, unknown> } | null)?.details?.study_reason) ?? ""));
    setDisabilities(((d.data ?? []) as { disability_type_code: string }[]).map((r) => r.disability_type_code));
    setPrior(((p.data ?? []) as { prior_education_code: string; recognition_code: string; qualification_name: string | null }[])
      .map((r) => ({ code: r.prior_education_code, recognition: r.recognition_code, name: r.qualification_name ?? "" })));
    type Raw = { id: string; status: string; study_reason_code: string | null; funding_source_code: string | null; intake: { name: string | null; label: string | null; start_date: string | null; course: { code: string; name: string } | null } | null };
    setEnrolments(((e.data ?? []) as unknown as Raw[]).map((r) => ({
      id: r.id, status: r.status, study_reason_code: r.study_reason_code, funding_source_code: r.funding_source_code,
      intakeName: r.intake?.name || r.intake?.label || r.intake?.start_date || "Intake", course: r.intake?.course ? `${r.intake.course.code} ${r.intake.course.name}` : "",
    })));
    // The application's data column is not readable from the browser (20261123165817); the answers are the student record's details.
    const latest = ((a.data ?? []) as { id: string; reference: string | null }[])[0];
    setApp(latest ? { id: latest.id, reference: latest.reference, values: { ...(((sd.data as { details?: AppValues } | null)?.details) ?? {}) } } : null);
    setUsi(latest ? await usiState(latest.id).catch(() => null) : null);
  }, [studentId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  const run = async (key: string, work: () => Promise<{ error: { message: string } | null } | void>, done: string): Promise<boolean> => {
    setBusy(key);
    try {
      const result = await work();
      if (result && result.error) throw new Error(result.error.message, { cause: result.error });
      push(done);
      setEditing(null);
      await load();
      onSaved?.();
      return true;
    } catch (e) { push(e instanceof Error ? friendly(e) : "The change could not be saved.", "error"); return false; }
    finally { setBusy(""); }
  };
  // STUDENT-AVETMISS-SAVE (owner 2026-12-05: "The student AVETMISS panel's save writes its own audit row (old -> new, per field, by
  // whom), for every field"): every save of this panel goes through student_avetmiss_save, which runs as the signed-in user (the tables'
  // own policies decide) and logs one audit row per changed field (lms_audit_log student_avetmiss_updated).
  // rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): one audited save for every AVETMISS field; no configurable value.
  const saveField = (field: string, value: unknown) => supabase.rpc("student_avetmiss_save", { p_student: studentId, p_field: field, p_value: value });
  const saveColumn = (column: CodeColumn, value: string) => run(`col-${column}`, async () => {
    const problem = column === "school_level_year" ? schoolYearProblem(value, student?.date_of_birth) : "";
    if (problem) throw new Error(problem);
    return saveField(column, value || null);
  }, "Saved.");
  const saveDisabilities = (next: string[]) => run("disabilities", async () => saveField("disability_types", next), "Disability types saved.");
  const savePrior = (next: PriorEducationRow[]) => run("prior", async () => {
    const problem = priorEducationProblem(next);
    if (problem) throw new Error(problem);
    return saveField("prior_education", next.map((r) => ({ code: r.code, recognition: r.recognition, name: r.name.trim() || null })));
  }, "Prior education saved.");
  // rule-policy: technical student-study-reason 2026-12-01 owner (STUDENT-STUDY-REASON): saved through student_set_study_reason (AVETMISS code checked); no configurable value.
  // USI-EDIT (owner, 2026-12-03: "allow an edit button so I can insert the USI"): the USI is typed here and kept on the student record's
  // details (usi_number, what avetmiss_student_missing checks); the format is checked first (10 characters, no 0, 1, I or O). A USI imported
  // from aXcelerate (details.usi) is offered to save as is.
  // rule-policy: technical usi-edit 2026-12-03 owner (USI-EDIT): the USI saved on the student record in the USI format; no configurable value.
  const saveUsi = (value: string) => run("usi", async () => saveField("usi", value), "USI saved.");
  const saveMainReason = (value: string) => run("main-study-reason", async () => saveField("study_reason", value), "Study reason saved.");
  const saveEnrolment = (id: string, column: "study_reason_code" | "funding_source_code", value: string) =>
    // rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the panel's audited save and school-year choice; fixed, no configurable value.
    run(`enr-${id}-${column}`, async () => saveField(`enrolment.${column}`, { enrolment: id, value: value || null }), "Saved.");

  if (error) return <Card className="p-5"><h2 className="font-heading text-base font-semibold text-foreground-900">AVETMISS details</h2><p role="alert" className="mt-2 text-sm text-red-700">{error}</p></Card>;
  if (!student) return <Card className="p-5"><p className="text-sm text-foreground-600" role="status">Loading AVETMISS details…</p></Card>;

  const shown = FIELDS.filter((f) => !f.when || f.when(student));
  // the saved answer may be the code or, from an older application, its label
  const reasonCode = (codes.study_reason ?? []).find((c) => c.code === mainReason || c.label === mainReason)?.code ?? "";
  const pendingEnglish = app ? String(app.values.english_proficiency_code ?? "") : "";
  const pendingTypes = app ? parseCodeList(app.values.disability_types) : [];
  const pendingPrior = app ? parsePriorEducation(app.values.prior_education) : [];
  const missingCount = shown.filter((f) => !student[f.column]).length
    + (student.disability_flag === "Y" && !disabilities.length ? 1 : 0) + (student.prior_education_flag === "Y" && !prior.length ? 1 : 0)
    + enrolments.filter((e) => !e.study_reason_code).length + (usi?.usi || app?.values.usi_number ? 0 : 1);
  // rule-policy: technical student-study-reason 2026-12-01 owner (STUDENT-STUDY-REASON): the main study reason counts as missing until an enrolment holds one; no configurable value.
  const missingTotal = missingCount + (!enrolments.length && !reasonCode ? 1 : 0);

  return (
    <Card className="p-5">
      <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
        <h2 className="font-heading text-base font-semibold text-foreground-900">AVETMISS details</h2>
        {missingTotal ? <Badge tone="warn">{missingTotal} missing</Badge> : <Badge tone="success">Complete</Badge>}
      </div>
      {codesError ? <p role="alert" className="mb-2 text-sm text-red-700">The AVETMISS code lists could not be loaded: {codesError}</p> : null}
      <dl className="grid grid-cols-1 gap-x-6 gap-y-3 text-sm sm:grid-cols-2" data-testid="avetmiss-fields">
        <div><dt className="text-xs text-foreground-500">Student number</dt><dd className="font-mono text-foreground-900" data-testid="avetmiss-student-number">{student.student_number || "—"}</dd></div>
        <div>
          <dt className="text-xs text-foreground-500">USI</dt>
          <dd className="text-foreground-900" data-testid="avetmiss-usi">
            {usi?.usi || String(app?.values.usi_number ?? "") ? <span className="font-mono">{usi?.usi || String(app?.values.usi_number ?? "")}</span> : <span className="text-foreground-500">Not given</span>}
            {!usi?.usi && !app?.values.usi_number ? missingBadge : null}
            {usi?.status !== "valid" && editing !== "usi" ? <button type="button" className="ml-1 cursor-pointer rounded p-0.5 text-foreground-500 hover:bg-background-100 hover:text-foreground-900" aria-label="Edit USI"
              onClick={() => { setEditing("usi"); setDraft(String(usi?.usi || app?.values.usi_number || app?.values.usi || "")); }} data-testid="avetmiss-edit-usi"><i className="ri-pencil-line" aria-hidden="true" /></button> : null}
            {editing === "usi" ? <span className="mt-1 flex flex-wrap items-center gap-2">
              <input aria-label="USI" className={`${BOX} w-40 font-mono`} value={draft} maxLength={10} placeholder="10 characters" autoFocus onChange={(e) => setDraft(e.target.value.toUpperCase().replace(/\s/g, ""))} />
              <Button size="sm" disabled={busy === "usi" || !USI_FORMAT.test(draft)} onClick={() => void saveUsi(draft)}>{busy === "usi" ? "Saving…" : "Save"}</Button>
              <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
              {draft && !USI_FORMAT.test(draft) ? <span className="w-full text-xs text-red-700">A USI is 10 letters and numbers (no 0, 1, I or O).</span> : null}
            </span> : !usi?.usi && !app?.values.usi_number && typeof app?.values.usi === "string" && USI_FORMAT.test(app.values.usi) ? (
              <PendingNote text={`From aXcelerate: ${app.values.usi}`} busy={busy === "usi"} onSave={() => void saveUsi(String(app.values.usi))} />) : null}
            {usi?.status ? <span className="ml-2"><Badge tone={usi.status === "valid" ? "success" : usi.status === "stale" ? "muted" : "warn"}>{USI_LABEL[usi.status] ?? usi.status}</Badge></span>
              : usi?.usi || app?.values.usi_number ? <span className="ml-2 text-xs text-foreground-500">not checked yet</span> : null}
            {usi?.verifiedAt ? <span className="block text-xs text-foreground-500">Checked {new Date(usi.verifiedAt).toLocaleDateString("en-AU", { timeZone: rtoZone() })}{usi.environment === "test" ? " (test service)" : ""}</span> : null}
          </dd>
        </div>
        {shown.map((f) => {
          const value = student[f.column] ?? "";
          const key = `col-${f.column}`;
          // The ASCL language list (avetmiss_codes 'language', 2026-11-25) once it is in the database; a typed 4-digit code before that.
          const set: AvetmissCodeSet | undefined = f.column === "home_language_code" && codes.language?.length ? "language" : f.set;
          // STUDENT-AVETMISS-SAVE: the school year is a year or "Not stated" ('@@@@', never typed by hand), checked against the date of birth.
          const isYear = f.column === "school_level_year";
          const problem = !draft ? "" : isYear ? schoolYearProblem(draft, student.date_of_birth) : f.pattern && !f.pattern.test(draft) ? (f.hint ?? "") : "";
          return (
            <div key={f.column} data-testid={`avetmiss-field-${f.column}`}>
              <dt className="text-xs text-foreground-500">{f.label}</dt>
              {editing === key ? (
                <dd className="mt-1 flex flex-wrap items-center gap-2">
                  {set ? (
                    <SearchableSelect aria-label={f.label} className={BOX} value={draft} onChange={(e) => setDraft(e.target.value)}>
                      <option value="">Not recorded</option>
                      {avetmissOptions(codes, set, value).map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
                    </SearchableSelect>
                  ) : isYear ? (
                    <>
                      <SearchableSelect aria-label={`${f.label}: year or not stated`} className={BOX} data-testid="avetmiss-school-year-kind"
                        value={draft === SCHOOL_YEAR_NOT_STATED ? "not-stated" : "year"}
                        onChange={(e) => setDraft(e.target.value === "not-stated" ? SCHOOL_YEAR_NOT_STATED : "")}>
                        <option value="year">Year</option>
                        <option value="not-stated">Not stated</option>
                      </SearchableSelect>
                      {/* // rule-policy: technical student-avetmiss-save 2026-12-05 owner (STUDENT-AVETMISS-SAVE): the panel's audited save and school-year choice; fixed, no configurable value. */}
                      {draft !== SCHOOL_YEAR_NOT_STATED ? <input aria-label={f.label} className={`${BOX} w-28`} value={draft} maxLength={4} inputMode="numeric" placeholder={f.hint}
                        onChange={(e) => setDraft(e.target.value.replace(/\D/g, ""))} /> : null}
                    </>
                  ) : <input aria-label={f.label} className={`${BOX} w-28`} value={draft} maxLength={4} placeholder={f.hint} onChange={(e) => setDraft(e.target.value.toUpperCase())} />}
                  <Button size="sm" disabled={busy === key || Boolean(problem)} onClick={() => void saveColumn(f.column, draft)}>{busy === key ? "Saving…" : "Save"}</Button>
                  <Button size="sm" variant="ghost" onClick={() => setEditing(null)}>Cancel</Button>
                  {problem ? <span role="alert" className="w-full text-xs text-red-700">{problem}</span> : null}
                </dd>
              ) : (
                <dd className="flex flex-wrap items-center gap-1 text-foreground-900">
                  {value ? <span>{set ? `${avetmissLabel(codes, set, value)}` : value === SCHOOL_YEAR_NOT_STATED ? "Not stated" : value}{set || value === SCHOOL_YEAR_NOT_STATED ? <span className="ml-1 text-xs text-foreground-500">({value})</span> : null}</span> : <span className="text-foreground-500">Not recorded</span>}
                  {!value ? missingBadge : null}
                  <button type="button" className="ml-1 cursor-pointer rounded p-0.5 text-foreground-500 hover:bg-background-100 hover:text-foreground-900" aria-label={`Edit ${f.label}`}
                    onClick={() => { setEditing(key); setDraft(value); }} data-testid={`avetmiss-edit-${f.column}`}><i className="ri-pencil-line" aria-hidden="true" /></button>
                  {f.column === "english_proficiency_code" && !value && pendingEnglish ? (
                    <PendingNote text={`From the application: ${avetmissLabel(codes, "english_proficiency", pendingEnglish)}`} busy={busy === key} onSave={() => void saveColumn("english_proficiency_code", pendingEnglish)} />
                  ) : null}
                </dd>
              )}
            </div>
          );
        })}
      </dl>

      {student.disability_flag === "Y" || disabilities.length ? (
        <section className="mt-5 border-t border-background-200 pt-4" data-testid="avetmiss-disabilities">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground-900">Disability types {student.disability_flag === "Y" && !disabilities.length ? missingBadge : null}</h3>
            {typesDraft === null ? <Button size="sm" variant="outline" onClick={() => setTypesDraft(disabilities)}>Edit</Button> : null}
          </div>
          {typesDraft !== null ? (
            <div className="space-y-2">
              <DisabilityTypesInput codes={codes} value={typesDraft} onChange={setTypesDraft} idPrefix="panel-disability" />
              <div className="flex gap-2"><Button size="sm" disabled={busy === "disabilities"} onClick={() => void saveDisabilities(typesDraft).then((ok) => { if (ok) setTypesDraft(null); })}>{busy === "disabilities" ? "Saving…" : "Save"}</Button><Button size="sm" variant="ghost" onClick={() => setTypesDraft(null)}>Cancel</Button></div>
            </div>
          ) : disabilities.length ? (
            <ul className="flex flex-wrap gap-1.5 text-sm">{disabilities.map((c) => <li key={c} className="rounded border border-background-300 px-2 py-0.5">{avetmissLabel(codes, "disability_type", c)}</li>)}</ul>
          ) : <p className="text-sm text-foreground-500">No disability types recorded.</p>}
          {!disabilities.length && pendingTypes.length && typesDraft === null ? (
            <PendingNote text={`From the application: ${pendingTypes.map((c) => avetmissLabel(codes, "disability_type", c)).join(", ")}`} busy={busy === "disabilities"} onSave={() => void saveDisabilities(pendingTypes)} />
          ) : null}
        </section>
      ) : null}

      {student.prior_education_flag === "Y" || prior.length ? (
        <section className="mt-5 border-t border-background-200 pt-4" data-testid="avetmiss-prior">
          <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
            <h3 className="text-sm font-semibold text-foreground-900">Prior education {student.prior_education_flag === "Y" && !prior.length ? missingBadge : null}</h3>
            {priorDraft === null ? <Button size="sm" variant="outline" onClick={() => setPriorDraft(prior.length ? prior : [{ code: "", recognition: "", name: "" }])}>{prior.length ? "Edit" : "Add"}</Button> : null}
          </div>
          {priorDraft !== null ? (
            <div className="space-y-2">
              <PriorEducationInput codes={codes} rows={priorDraft} onChange={setPriorDraft} />
              {priorDraft.length && priorEducationProblem(priorDraft) ? <p className="text-xs text-amber-800">{priorEducationProblem(priorDraft)}</p> : null}
              <div className="flex gap-2"><Button size="sm" disabled={busy === "prior" || Boolean(priorEducationProblem(priorDraft))} onClick={() => void savePrior(priorDraft).then((ok) => { if (ok) setPriorDraft(null); })}>{busy === "prior" ? "Saving…" : "Save"}</Button><Button size="sm" variant="ghost" onClick={() => setPriorDraft(null)}>Cancel</Button></div>
            </div>
          ) : prior.length ? (
            <ul className="space-y-1 text-sm">{prior.map((r) => <li key={`${r.code}|${r.recognition}`}>{avetmissLabel(codes, "prior_education", r.code)} · {avetmissLabel(codes, "prior_education_recognition", r.recognition)}{r.name ? ` · ${r.name}` : ""}</li>)}</ul>
          ) : <p className="text-sm text-foreground-500">No prior education recorded.</p>}
          {!prior.length && pendingPrior.length && priorDraft === null ? (
            <PendingNote text={`From the application: ${pendingPrior.map((r) => `${avetmissLabel(codes, "prior_education", r.code)}${r.name ? ` (${r.name})` : ""}`).join("; ")}`}
              busy={busy === "prior"} onSave={() => void savePrior(pendingPrior)} />
          ) : null}
        </section>
      ) : null}

      <section className="mt-5 border-t border-background-200 pt-4" data-testid="avetmiss-study-reason">
        <h3 className="mb-2 text-sm font-semibold text-foreground-900">Main study reason</h3>
        <div className="max-w-md">
          {/* // rule-policy: technical student-study-reason 2026-12-01 owner (STUDENT-STUDY-REASON): required until an enrolment holds it; no configurable value. */}
          <CodeSelect label="Study reason (used when the student is enrolled)" set="study_reason" codes={codes} value={reasonCode || null}
            busy={busy === "main-study-reason"} onSave={(v) => { if (v) void saveMainReason(v); }} optional={enrolments.length > 0} />
        </div>
      </section>

      <section className="mt-5 border-t border-background-200 pt-4" data-testid="avetmiss-enrolments">
        <h3 className="mb-2 text-sm font-semibold text-foreground-900">Qualifications</h3>
        {/* // rule-policy: technical student-study-reason 2026-12-01 owner (STUDENT-STUDY-REASON): explanatory wording only; no configurable value. */}
        {!enrolments.length ? <p className="text-sm text-foreground-500">No intake enrolments yet. Each enrolment takes the main study reason above; the funding source is recorded once the student is placed in an intake{app?.values.study_reason ? ` (the application says: ${String(app.values.study_reason)})` : ""}.</p> : (
          <ul className="space-y-3">{enrolments.map((e) => (
            <li key={e.id} className="rounded-md border border-background-200 p-3 text-sm">
              <p className="font-medium text-foreground-900">{e.course || "Course"} · {e.intakeName} <span className="text-xs font-normal text-foreground-500">(Qualification {qualificationLabel(e.status)})</span></p>
              <div className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-2">
                <CodeSelect label="Study reason" set="study_reason" codes={codes} value={e.study_reason_code} busy={busy === `enr-${e.id}-study_reason_code`} onSave={(v) => void saveEnrolment(e.id, "study_reason_code", v)} />
                <CodeSelect label="Funding source" set="funding_source" codes={codes} value={e.funding_source_code} busy={busy === `enr-${e.id}-funding_source_code`} onSave={(v) => void saveEnrolment(e.id, "funding_source_code", v)} optional />
              </div>
            </li>
          ))}</ul>
        )}
      </section>
    </Card>
  );
}

const USI_FORMAT = /^[A-HJ-NP-Z2-9]{10}$/;
const USI_LABEL: Record<string, string> = { valid: "Verified", mismatch: "Details do not match", not_found: "Not found", deactivated: "Deactivated", stale: "Needs a new check" };

function PendingNote({ text, busy, onSave }: { text: string; busy: boolean; onSave: () => void }) {
  return (
    <span className="mt-1 flex w-full flex-wrap items-center gap-2 rounded border border-sky-200 bg-sky-50 px-2 py-1 text-xs text-sky-900" data-testid="avetmiss-pending">
      <span>{text} <em className="not-italic text-sky-700">(not saved yet)</em></span>
      <Button size="sm" variant="outline" disabled={busy} onClick={onSave}>{busy ? "Saving…" : "Save"}</Button>
    </span>
  );
}

function CodeSelect({ label, set, codes, value, busy, onSave, optional = false }: {
  label: string; set: AvetmissCodeSet; codes: AvetmissCodes; value: string | null; busy: boolean; onSave: (value: string) => void; optional?: boolean;
}) {
  return (
    <label className="block">
      <span className="text-xs text-foreground-500">{label}{!value && !optional ? missingBadge : null}</span>
      <SearchableSelect aria-label={label} className={`${BOX} mt-1 w-full`} disabled={busy} value={value ?? ""} onChange={(e) => onSave(e.target.value)}>
        <option value="">Not recorded</option>
        {avetmissOptions(codes, set, value).map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}
      </SearchableSelect>
    </label>
  );
}

/** Database refusals in plain words. */
function friendly(error: unknown): string {
  const message = dbErrorText(error);
  if (/row-level security|permission denied/i.test(message)) return "You do not have permission to change this.";
  if (/_check|violates check/i.test(message)) return "That value is not accepted. Choose one from the list.";
  if (/duplicate key/i.test(message)) return "That entry is already recorded.";
  return userErrorMessage(error);
}
