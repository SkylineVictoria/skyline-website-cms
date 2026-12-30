/**
 * ASM-PDF-TEMPLATE phase 3: what prints in each field of the workbook for one attempt, from the locked snapshot of the student's
 * submission and the trainer's marks (pure; the stamping is stamp.ts).
 *
 *  - the student's answers, declarations and record values: from the attempt's snapshot (never from the live draft);
 *  - each question's Satisfactory Yes / No and the Performance Outcome rows: the question's mark;
 *  - the written evidence rows: Yes when the student answered the question, unless the trainer changed it;
 *  - the results sheet and the summary sheet: each attempt column from that attempt (task results, date, feedback, the outcome,
 *    the assessor's sign-off and the student's acknowledgement);
 *  - every other trainer field (Evidence Outcome rows, Appendix A, office use…): what the trainer filled in.
 * ASM-DATES (owner 2026-11-27): dates are never typed. Every student date (date fields, declaration and signature dates, date of
 * submission) is the attempt's submission date; every trainer date (results sheet, summary sheet, checklists, the assessor's
 * signature date) is that attempt's marking date (markedOn); the acknowledgement date is when the student acknowledged.
 */
import { rtoZone } from "../../brandText";
import type { PdfTemplate, TemplateField } from "./model";
import { isFilled, reviewName } from "./student";

export interface PdfSig { signerName: string; signaturePng: string | null; signedAt: string; statement?: string }
export interface Snapshot { answers: { pdf?: Record<string, string>; pdfChoice?: Record<string, string> }; signatures: Record<string, PdfSig>; record: SnapshotRecord; hash: string; createdAt?: string }
export interface SnapshotRecord { studentName?: string; studentRef?: string; studentEmail?: string; trainers?: string[]; unitCode?: string; unitName?: string; qualificationCode?: string; qualificationName?: string; attemptNo?: number; startedAt?: string; submittedAt?: string }
export interface BundleResult { questionId: string; criterionId?: string | null; outcome: "S" | "NYS" | null; feedback?: string;
  /** ASM-RESUBMISSION-CARRY: carried (locked) from an earlier attempt of the round */
  carried?: { fromAttemptId: string; attemptNo: number; markedBy: string | null; markedAt: string | null } | null }
export interface BundleTask { taskId: string; outcome: "S" | "NYS" | null; feedback?: string; signedAt?: string | null }
export interface BundleAttempt {
  id: string; attemptNo: number; state: string; submittedAt?: string | null; returnedAt?: string | null; finalisedAt?: string | null;
  /** ASM-END-DATE-RESET: the attempt's round (1 until the first Reset); SUMMARY-COLUMNS counts columns within the round. */
  round?: number;
  /** ASM-DATES: the trainer's marking / result date (YYYY-MM-DD, institution time zone) */
  markedOn?: string | null;
  /** ASM-OFFICE-USE: the official attempt date an admin set (office use / correction); empty = the submission day. */
  attemptOn?: string | null;
  outcome?: "S" | "NYS" | null; overallFeedback?: string; rowVersion?: number;
  results: BundleResult[]; taskResults: BundleTask[]; assessorResponses?: { pdf?: Record<string, string>; pdfChoice?: Record<string, string>; [k: string]: unknown };
  snapshot: Snapshot | null; signoff: PdfSig | null; acknowledgement: PdfSig | null;
  /** ASM-RESULT-NOTICE: when the result notice (result, feedback, appeal rights) was sent; acknowledgement = only ones signed before. */
  resultNotifiedAt?: string | null;
  /** The official stored PDF (the acknowledged copy when there is one, else the sign-off copy); outputs = every stored copy. */
  output: StoredPdf | null; outputs?: StoredPdf[];
  /** ASM-RESUBMISSION-CARRY: what this attempt carried forward, locked */
  carry?: { sourceAttemptId: string; sourceAttemptNo: number; evaluationLocked: boolean; questions: { questionId: string; attemptNo: number; markedBy: string | null; markedAt: string | null; feedback: string }[] } | null;
}
export interface StoredPdf { kind?: "final" | "acknowledged" | "office_use"; revision?: number; path: string; pdfSha256: string; snapshotHash: string; markingHash?: string; acknowledgementHash?: string; createdAt: string }
export interface PdfBundle { attemptId: string; attemptNo: number; studentId?: string; unitId?: string | null; role: "trainer" | "student"; canAssess: boolean; template: PdfTemplate; attempts: BundleAttempt[]; officeUse?: import("./officeUsePage").OfficeUsePdf | null; officeLayout?: OfficeLayout | null }
/** OFFICE-USE-IN-BOX (owner 2026-12-02): the office-use fields of a workbook version (null until placed). */
export interface OfficeLayout { versionId: string; fields: import("./stamp").OfficeField[]; found: boolean; source: "auto" | "admin"; scannedAt: string | null; confirmedAt: string | null; confirmedBy: string | null }

export type StampValue = { kind: "text"; text: string; by: "student" | "trainer" | "record" } | { kind: "tick"; by: "student" | "trainer" | "record" } | { kind: "png"; png: string; name: string; by: "student" | "trainer" };

export const fmtDate = (iso: string | null | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? "" : d.toLocaleDateString("en-AU", { day: "2-digit", month: "2-digit", year: "numeric", timeZone: rtoZone() });
};

/** A stored day (YYYY-MM-DD) as printed; a timestamp as its Melbourne day. */
export const fmtDay = (v: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(v ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : fmtDate(v);
};
/** The attempt's submission date (its locked snapshot's, else the attempt's). */
const submitted = (a: BundleAttempt | undefined) => (a?.attemptOn ? fmtDay(a.attemptOn) : fmtDate(a?.snapshot?.record?.submittedAt ?? a?.submittedAt));

/** SIGN-ONCE (owner 2026-12-02): the attempt's submission signature: the workbook declaration signed at submit, else any it signed. */
export const submissionSig = (a: BundleAttempt | undefined): PdfSig | null => {
  const s = a?.snapshot?.signatures ?? {};
  return s.pack ?? Object.keys(s).sort().map((k) => s[k]).find((x) => x?.signaturePng) ?? null;
};

const resultOf = (a: BundleAttempt | undefined, key: string | null | undefined) => key ? a?.results.find((r) => r.questionId === key && !r.criterionId)?.outcome ?? null : null;
const taskOf = (a: BundleAttempt | undefined, task: number | null | undefined) => task == null ? undefined : a?.taskResults.find((t) => t.taskId === String(task));
const tick = (by: "student" | "trainer" | "record"): StampValue => ({ kind: "tick", by });
const text = (t: string | null | undefined, by: "student" | "trainer" | "record"): StampValue | null => (t && t.trim() ? { kind: "text", text: t, by } : null);

/**
 * What must be answered before an attempt's result is released (the same rules and words as public.asm_template_marking_missing):
 * every question marked Yes or No (the Performance Outcome rows of the marking checklists follow these marks), and every checklist
 * row the trainer ticks (Evidence Outcome rows; Performance rows that name activities rather than questions). Each attempt on its own.
 */
export function markingMissing(t: PdfTemplate, results: { questionId: string; outcome: "S" | "NYS" | null }[], choice: Record<string, string>): string[] {
  return markingMissingItems(t, results, choice).map((m) => m.message);
}

/** ASM-MARKING-CONSISTENCY: what the release still needs, each item pointing at its question or checklist row (to jump to it). */
export interface MissingItem { message: string; questionKey?: string; group?: string; page?: number }
export function markingMissingItems(t: PdfTemplate, results: { questionId: string; outcome: "S" | "NYS" | null }[], choice: Record<string, string>): MissingItem[] {
  const out: MissingItem[] = [];
  for (const q of t.questions) if (!results.find((r) => r.questionId === q.key)?.outcome) out.push({ message: `${reviewName(t, q)} is not marked yet.`, questionKey: q.key, page: q.header.page });
  for (const row of checklistRows(t)) if (!choice[row.group]) out.push({ message: `Marking checklist, page ${row.page}: "${row.label}" has no Yes / No.`, group: row.group, page: row.page });
  return out;
}

// rule-policy: technical asm-checklist-role ASM-MARKING-CONSISTENCY (owner 2026-11-30 decision A): wording that makes an Evidence Outcome row Required for Competent; mirrors public.asm_checklist_role.
const REQUIRED_WORDING = /(plagiari|collusion|cheating|covering all|all the questions|all the templates|written report|role-?play|length|depth|sufficient|format)/i;
/** The row's role for the overall result: the admin's choice on the template, else its wording (the same rule as public.asm_checklist_role). */
// rule-policy: technical asm-marking-consistency ASM-MARKING-CONSISTENCY (owner 2026-11-30, decisions A-B): checklist row roles and the overall result follow the marks; no configurable value.
export const checklistRole = (f: TemplateField): "required" | "record" => f.outcomeRole ?? (REQUIRED_WORDING.test(f.label ?? "") ? "required" : "record");

/** The checklist rows the trainer answers (Evidence Outcome rows; Performance rows that name no question), in page order, one per Yes / No group. */
// rule-policy: technical asm-marking-consistency ASM-MARKING-CONSISTENCY (owner 2026-11-30, decisions A-B): checklist row roles and the overall result follow the marks; no configurable value.
export interface ChecklistRow { group: string; page: number; label: string; role: "required" | "record"; yes: string; no: string }
export function checklistRows(t: PdfTemplate): ChecklistRow[] {
  const rows: ChecklistRow[] = [];
  const seen = new Set<string>();
  for (const f of [...t.fields].sort((a, b) => a.page - b.page || a.y - b.y)) {
    if (f.role !== "trainer" || f.kind !== "yes_no" || !f.group || seen.has(f.group)) continue;
    if (!(f.checklist === "evidence" || (f.checklist === "performance" && !f.questionKey))) continue;
    seen.add(f.group);
    const options = t.fields.filter((x) => x.group === f.group && x.kind === "yes_no").map((x) => x.option ?? "");
    rows.push({ group: f.group, page: f.page, label: f.label, role: checklistRole(f), yes: options.find((o) => o.toLowerCase() === "yes") ?? "yes", no: options.find((o) => o.toLowerCase() !== "yes") ?? "no" });
  }
  return rows;
}

/**
 * ASM-MARKING-CONSISTENCY (owner 2026-11-30, decision B, the same rule as public.asm_marking_outcome): Not Yet Satisfactory as soon
 * as a question is Not Satisfactory or a required checklist row is No (with the reasons); Satisfactory once every question is
 * Satisfactory and every checklist row is answered with every required row Yes; null while that is not known yet.
 */
export function markingOutcome(t: PdfTemplate, results: { questionId: string; outcome: "S" | "NYS" | null }[], choice: Record<string, string>): { outcome: "S" | "NYS" | null; reasons: string[] } {
  const reasons: string[] = [];
  let open = false;
  for (const q of t.questions) {
    const o = results.find((r) => r.questionId === q.key)?.outcome;
    if (!o) open = true; else if (o === "NYS") reasons.push(`${reviewName(t, q)} is Not Satisfactory`);
  }
  for (const row of checklistRows(t)) {
    const v = choice[row.group];
    // rule-policy: technical asm-marking-consistency ASM-MARKING-CONSISTENCY (owner 2026-11-30, decisions A-B): checklist row roles and the overall result follow the marks; no configurable value.
    if (!v) open = true; else if (v.toLowerCase() !== "yes" && row.role === "required") reasons.push(`Page ${row.page}: "${row.label}" is No`);
  }
  if (reasons.length) return { outcome: "NYS", reasons };
  return { outcome: open ? null : "S", reasons };
}

/** Did the student answer this question in the snapshot (any of their fields filled)? */
export function answered(t: PdfTemplate, snap: Snapshot | null, key: string): boolean {
  if (!snap) return false;
  return t.fields.some((f) => f.role === "student" && f.questionKey === key && (f.group && (f.kind === "yes_no" || f.kind === "rating") ? snap.answers.pdfChoice?.[f.group] === f.option : isFilled(snap.answers.pdf?.[f.id])));
}

/**
 * The value of every field for attempt `attemptNo` (default: the bundle's attempt). trainer: false leaves out the trainer's marks
 * (an attempt submitted but not released to the student).
 */
export function stampValues(b: PdfBundle, opts: { attemptNo?: number; trainer?: boolean } = {}): Map<string, StampValue> {
  const t = b.template;
  const n = opts.attemptNo ?? b.attemptNo;
  const withTrainer = opts.trainer ?? true;
  const cur = b.attempts.find((a) => a.attemptNo === n);
  // SUMMARY-COLUMNS (owner 2026-12-02): a field's attempt column (1st, 2nd, 3rd) is the counted attempt in that position: voided
  // attempts and attempts before a Reset fill no column, the counted ones fill the columns in order (attempt 1 voided: attempt 2 is
  // the 1st column). Without a column the field belongs to the drawn attempt.
  const counted = b.attempts.filter((a) => a.state !== "void" && (a.round ?? 1) === (cur?.round ?? 1)).sort((x, y) => x.attemptNo - y.attemptNo);
  const byNo = (k: number | null | undefined) => (k == null ? cur : counted[k - 1]);
  const snap = cur?.snapshot ?? null;
  const rec = snap?.record ?? {};
  const out = new Map<string, StampValue>();
  const kindOf = (page: number) => t.pages[page - 1]?.kind;
  const decided = [...b.attempts].filter((a) => a.attemptNo <= n && (a.state === "returned" || a.state === "final")).pop();
  const sigOf = (slot: string | null | undefined, attempt: number | null | undefined): PdfSig | null => {
    if (!slot) return null;
    if (slot === "signoff") return withTrainer ? byNo(attempt)?.signoff ?? null : null;
    // SIGN-ONCE (owner 2026-12-02): the student signs once, at submission; that signature is every student signature of the workbook:
    // the summary sheet's student box of each counted attempt column (the old acknowledgement slot) and any declaration not signed on
    // its own (earlier attempts keep the declarations they signed). No student box is left empty.
    if (slot === "ack") return submissionSig(byNo(attempt));
    return snap?.signatures?.[slot] ?? submissionSig(cur);
  };
  for (const f of t.fields) {
    let v: StampValue | null = null;
    if (f.kind === "signature") {
      // every signature line shows its own signature: the student's declaration / pack / acknowledgement, the assessor's sign-off
      const by = f.role === "student" ? "student" : "trainer";
      const s = sigOf(f.slot ?? (by === "student" ? "pack" : "signoff"), f.attempt);
      v = s ? (s.signaturePng ? { kind: "png", png: s.signaturePng, name: s.signerName, by } : text(s.signerName, by)) : null;
    } else if (f.role === "student") {
      // SIGN-ONCE: the summary sheet's student date is that attempt's submission date
      if (f.step === "acknowledge") v = f.kind === "date" ? text(submitted(byNo(f.attempt)), "student") : null;
      else if (f.kind === "date") v = text(submitted(cur), "student");
      else if ((f.kind === "yes_no" || f.kind === "rating") && f.group) v = snap?.answers.pdfChoice?.[f.group] === f.option ? tick("student") : null;
      else if (f.kind === "checkbox") v = snap?.answers.pdf?.[f.id] === "true" ? tick("student") : null;
      else v = text(snap?.answers.pdf?.[f.id], "student");
    } else if (f.role === "auto") {
      v = autoValue(f, rec, cur, byNo, withTrainer);
    } else if (withTrainer) {
      v = trainerValue(t, f, cur, byNo, decided, snap, kindOf(f.page));
    }
    if (v) out.set(f.id, v);
  }
  return out;
}

function autoValue(f: TemplateField, rec: SnapshotRecord, cur: BundleAttempt | undefined, byNo: (k: number | null | undefined) => BundleAttempt | undefined, withTrainer: boolean): StampValue | null {
  const marked = (a: BundleAttempt | undefined) => (withTrainer ? fmtDay(a?.markedOn) : "");
  switch (f.dataKey) {
    case "student_name": return text(rec.studentName, "record");
    case "student_id": return text(rec.studentRef, "record");
    case "student_email": return text(rec.studentEmail, "record");
    case "trainer_name": return text(cur?.signoff?.signerName ?? (rec.trainers ?? []).join(", "), "record");
    case "unit_code": return text(rec.unitCode, "record");
    case "unit_name": return text(rec.unitName, "record");
    case "unit_code_name": return text(`${rec.unitCode ?? ""} ${rec.unitName ?? ""}`.trim(), "record");
    case "qualification_code": return text(rec.qualificationCode, "record");
    case "qualification_name": return text(rec.qualificationName, "record");
    case "start_date": return text(fmtDate(rec.startedAt), "record");
    case "end_date": case "submission_date": return text(submitted(cur), "record");
    case "signoff_date": return text(marked(cur), "record");
    // SIGN-ONCE (owner 2026-12-02): every student signature is dated with the submission (the summary sheet's student box too)
    case "acknowledged_date": return text(submitted(cur), "record");
    // the declarations and the student's summary box are dated with the submission, the assessor's signature with the marking date
    case "signed_date": return text(f.slot === "signoff" ? marked(byNo(f.attempt)) : submitted(byNo(f.attempt)), "record");
    // a stored date, never the day the PDF is drawn: the marking date once there is one, else the submission date
    case "today": return text(marked(cur) || submitted(cur), "record");
    case "submission_method": return f.option === "lms" ? tick("record") : null;
    default: return null;
  }
}

/** ASM-RESUBMISSION-CARRY: on the results sheet, the task's questions carried (Satisfactory, locked) from an earlier attempt, labelled as such. */
export function carriedNote(t: PdfTemplate, a: BundleAttempt | undefined, task: number | null | undefined): string {
  if (!a || task == null) return "";
  const byAttempt = new Map<number, string[]>();
  for (const q of t.questions) {
    if (q.task !== task) continue;
    const c = a.results.find((r) => r.questionId === q.key && !r.criterionId)?.carried;
    if (c) byAttempt.set(c.attemptNo, [...(byAttempt.get(c.attemptNo) ?? []), reviewName(t, q)]);
  }
  return [...byAttempt].map(([n, qs]) => `Satisfactory in attempt ${n} (carried): ${qs.join(", ")}`).join("\n");
}

function trainerValue(t: PdfTemplate, f: TemplateField, cur: BundleAttempt | undefined, byNo: (k: number | null | undefined) => BundleAttempt | undefined,
  decided: BundleAttempt | undefined, snap: Snapshot | null, pageKind: string | undefined): StampValue | null {
  const choice = cur?.assessorResponses?.pdfChoice ?? {};
  const own = cur?.assessorResponses?.pdf ?? {};
  const pick = (yes: boolean | null) => (yes === null ? null : (f.option === "yes") === yes ? tick("trainer") : null);
  const sOf = (o: "S" | "NYS" | null | undefined) => (o == null ? null : o === "S");
  const page = t.pages[f.page - 1];
  // ASM-DATES: every trainer date (results sheet, summary sheet, checklists, office use) is the attempt's marking date
  if (f.kind === "date") return text(fmtDay(byNo(f.attempt)?.markedOn), "trainer");
  // the question's own Satisfactory Yes / No and its Performance Outcome row
  if (f.kind === "yes_no" && f.group?.startsWith("q.")) return pick(sOf(resultOf(cur, f.questionKey ?? f.group.slice(2))));
  if (f.checklist === "performance" && f.questionKey) return pick(sOf(resultOf(cur, f.questionKey)));
  if (f.checklist === "written" && f.questionKey && f.group) return choice[f.group] ? (choice[f.group] === f.option ? tick("trainer") : null) : pick(answered(t, snap, f.questionKey));
  if (pageKind === "results_sheet") {
    const r = taskOf(byNo(f.attempt), page?.task);
    if (f.kind === "yes_no") return pick(sOf(r?.outcome));
    if (f.kind === "text") return text([r?.feedback?.trim(), carriedNote(t, byNo(f.attempt), page?.task)].filter(Boolean).join("\n"), "trainer");
  }
  if (pageKind === "summary") {
    const a = byNo(f.attempt);
    const task = /Task\s*-?\s*(\d+)/i.exec(f.label)?.[1];
    if (f.kind === "yes_no") return task ? pick(sOf(taskOf(a, Number(task))?.outcome)) : /final|competent|result/i.test(f.label) ? pick(sOf(a && (a.state === "returned" || a.state === "final") ? a.outcome : null)) : null;
    if (f.kind === "text" && f.attempt == null && /feedback/i.test(f.label)) return text(decided?.overallFeedback, "trainer");
  }
  if ((f.kind === "yes_no" || f.kind === "rating") && f.group) return choice[f.group] === f.option ? tick("trainer") : null;
  if (f.kind === "checkbox") return own[f.id] === "true" ? tick("trainer") : null;
  return text(own[f.id], "trainer");
}
