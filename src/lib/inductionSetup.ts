// INDUCTION-SETUP-COMPLETE (owner 2026-12-21): an induction is Completed only when the induction form is signed, the payment plan is
// confirmed and the training plan is allocated. Signing gives "Signed – setup pending"; the last of the three completes it by itself (the
// database decides: public.induction_setup_state / induction_setup_pending, training_plan_get / _allocate / _send, payment_plan_send,
// migration 20261222010000). The training plan and payment plan PDFs are built here on the SLIT letterhead and stored with a SHA-256.
import { supabase } from "@/pages/admin/lib/supabase";
import { renderLetterPdf } from "@/lib/invoicePdf";
import { money } from "@/lib/studentPaymentsRules";
import type { StaffPlan } from "@/lib/studentPayments";
import type { LetterValue } from "../../supabase/functions/_shared/letter-variables";

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw Object.assign(new Error(error.message), { code: error.code });
  return data as T;
}

export type SetupItem = "signed" | "payment_plan" | "training_plan";
export interface SetupQualification { enrolmentId: string; code: string | null;
  paymentPlan: { needed: boolean; done: boolean; planId: string | null; draft: boolean }; trainingPlan: { done: boolean; version: number | null } }
export interface InductionSetup {
  applicationId: string; studentId: string | null; signed: boolean; signedOn: string | null; completedAt: string | null; completedBy: string | null;
  paymentPlan: boolean; paymentPlanDraft: boolean; trainingPlan: boolean; complete: boolean; missing: SetupItem[]; qualifications: SetupQualification[];
  /** induction_setup_pending only */ reference?: string | null; studentName?: string | null;
}
export const inductionSetupState = (applicationId: string) => rpc<InductionSetup>("induction_setup_state", { p_application: applicationId });
export const inductionSetupPending = () => rpc<InductionSetup[]>("induction_setup_pending");

export const SETUP_LABEL: Record<SetupItem, string> = { signed: "Induction form signed", payment_plan: "Payment plan", training_plan: "Training plan" };
/** "Payment plan, Training plan" for the chips and the Needs attention group. */
export const missingLabels = (s: Pick<InductionSetup, "missing">) => s.missing.map((m) => SETUP_LABEL[m]);

export interface TrainingPlanUnit { unitId: string; code: string; name: string; kind: "prereq" | "regular"; startDate: string | null; endDate: string | null; hours: number | null; deliveryMode: string | null }
export interface TrainingPlanVersion { id: string; version: number; status: "allocated" | "superseded"; changeNote: string; reason: string | null;
  changes: { code: string; fromStart: string | null; fromEnd: string | null; toStart: string; toEnd: string }[]; by: string | null; at: string; documentId: string | null }
export interface TrainingPlanSend { at: string; by: string | null; to: string; template: string; state: string | null }
export interface TrainingPlan {
  enrolmentId: string; applicationId: string | null; studentId: string; studentName: string | null; studentNumber: string | null; studentEmail: string | null;
  courseCode: string | null; courseTitle: string | null; type: string | null; coeNumber: string | null; voeNumber: string | null; status: string;
  startDate: string | null; endDate: string | null; proposed: TrainingPlanUnit[];
  current: { id: string; version: number; units: TrainingPlanUnit[]; createdAt: string; by: string | null; changeNote: string; reason: string | null; documentId: string | null; pdfNeeded: boolean } | null;
  versions: TrainingPlanVersion[]; sends: TrainingPlanSend[]; canAllocate: boolean; headerHtml: string; letterValues: Record<string, LetterValue>;
}
export const trainingPlanGet = (enrolmentId: string) => rpc<TrainingPlan>("training_plan_get", { p_enrolment: enrolmentId });
export const trainingPlanSend = (enrolmentId: string) => rpc<{ deliveryId: string; sent: boolean }>("training_plan_send", { p_enrolment: enrolmentId });

const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\{\{/g, "{ {");
/** DD/MM/YYYY, as the rest of the app. */
export const auDay = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
};
const p = (html: string, style = "") => `<p${style ? ` style="${style}"` : ""}>${html}</p>`;
const cell = (html: string, style = "") => `<td style="border:0.75pt solid #808080;padding:3pt 5pt;vertical-align:top;${style}">${html}</td>`;
const head = (text: string, style = "") => cell(`<strong>${esc(text)}</strong>`, `background-color:#eef4fc;${style}`);
/** The course's predominant delivery mode (AVETMISS: I internal, E external, W workplace). */
const DELIVERY: Record<string, string> = { I: "On campus", E: "External (online / distance)", W: "Workplace" };
export const deliveryLabel = (code: string | null | undefined) => (code ? DELIVERY[code] ?? code : "—");

function studentTable(name: string | null, number: string | null, course: string, qualification: string): string {
  return `<table style="width:100%;border:0.75pt solid #808080"><tr>${head("Student")}${head("Course")}</tr><tr>`
    + cell(`${esc(name ?? "")}${number ? `<br>Student ID ${esc(number)}` : ""}`) + cell(`${esc(course)}${qualification ? `<br>${esc(qualification)}` : ""}`) + `</tr></table>`;
}

/** The training plan body: every unit with its planned dates, hours (Your RTO hours) and delivery mode, PreReq units first. */
export function trainingPlanHtml(plan: TrainingPlan, units: TrainingPlanUnit[], version: number): string {
  const qual = [plan.type === "CoE" && plan.coeNumber ? `CoE ${plan.coeNumber}` : plan.type === "VoE" && plan.voeNumber ? `VoE ${plan.voeNumber}` : plan.type ?? "",
    plan.startDate ? `${auDay(plan.startDate)} – ${auDay(plan.endDate)}` : ""].filter(Boolean).join(" · ");
  const rows = units.map((u, i) => `<tr>${cell(String(i + 1))}${cell(`${esc(u.code)}<br>${esc(u.name)}`)}${cell(u.kind === "prereq" ? "PreReq" : "Regular")}`
    + `${cell(auDay(u.startDate))}${cell(auDay(u.endDate))}${cell(u.hours != null ? String(u.hours) : "—", "text-align:right")}${cell(esc(deliveryLabel(u.deliveryMode)))}</tr>`).join("");
  const hours = units.reduce((s, u) => s + (u.hours ?? 0), 0);
  return [
    p(`<strong>Training plan</strong> · version ${version}`, "font-size:13pt;margin-bottom:6pt"),
    studentTable(plan.studentName, plan.studentNumber, [plan.courseCode, plan.courseTitle].filter(Boolean).join(" "), qual),
    p("", "margin-bottom:6pt"),
    `<table style="width:100%;border:0.75pt solid #808080"><tr>${head("#")}${head("Unit")}${head("Stage")}${head("Planned start")}${head("Planned end")}${head("Hours", "text-align:right")}${head("Delivery")}</tr>${rows}</table>`,
    p(`${units.length} unit${units.length === 1 ? "" : "s"} · ${hours} hours in total.`, "margin-top:6pt"),
    p("The dates are planned and follow your class timetable. If your batch or class dates change, your training plan is updated and you can see the latest version in your student portal.",
      "font-size:8.5pt;margin-top:8pt;color:#555555"),
  ].join("");
}

/** The confirmed payment plan body: the schedule of tuition instalments. */
export function paymentPlanHtml(plan: StaffPlan): string {
  const rows = plan.instalments.filter((i) => i.kind === "tuition" && !i.excluded)
    .map((i) => `<tr>${cell(String(i.n))}${cell(auDay(i.dueDate))}${cell(money(i.amountCents), "text-align:right")}</tr>`).join("");
  const qual = [plan.enrolmentType === "CoE" && plan.coeNumber ? `CoE ${plan.coeNumber}` : plan.enrolmentType ?? "",
    plan.courseStartDate ? `${auDay(plan.courseStartDate)} – ${auDay(plan.courseEndDate)}` : ""].filter(Boolean).join(" · ");
  return [
    p(`<strong>Payment plan</strong> · ${esc(plan.planName)} · version ${plan.version}`, "font-size:13pt;margin-bottom:6pt"),
    studentTable(plan.studentName, plan.studentNumber, [plan.courseCode, plan.courseTitle].filter(Boolean).join(" "), qual),
    p("", "margin-bottom:6pt"),
    `<table style="width:100%;border:0.75pt solid #808080"><tr>${head("Instalment")}${head("Due date")}${head("Amount", "text-align:right")}</tr>${rows}</table>`,
    p(`<strong>Total payable ${money(plan.lines.totalPayableCents)}</strong>`, "margin-top:6pt"),
    p("Each instalment is invoiced before its due date. You can see your invoices and pay online in Fees & payments in your student portal. Fees are charged under your written agreement and the Fees and Refund Policy.",
      "font-size:8.5pt;margin-top:8pt;color:#555555"),
  ].join("");
}

async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest("SHA-256", bytes as unknown as ArrayBuffer);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, "0")).join("");
}
function base64(bytes: Uint8Array): string {
  let s = "";
  for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(s);
}

export interface AllocateResult { planId: string; version: number; documentId: string; deliveryId: string | null; sent: boolean;
  induction: { completed: boolean; setupPending: boolean; problem: string | null } | null }
/** Allocates the training plan (the dates as shown, a reason when they were changed), its PDF stored and sent when ticked. */
export async function allocateTrainingPlan(plan: TrainingPlan, units: TrainingPlanUnit[], reason: string, send: boolean): Promise<AllocateResult> {
  const version = (plan.versions[0]?.version ?? 0) + 1;
  const bytes = await renderLetterPdf(`Training plan ${plan.courseCode ?? ""}`, plan.headerHtml, trainingPlanHtml(plan, units, version), plan.letterValues);
  return rpc<AllocateResult>("training_plan_allocate", {
    p_enrolment: plan.enrolmentId, p_units: units.map((u) => ({ unitId: u.unitId, startDate: u.startDate, endDate: u.endDate })), p_reason: reason,
    p_content: base64(bytes), p_sha256: await sha256Hex(bytes), p_send: send,
  });
}

/** After Confirm plan: the plan's PDF stored on the Qualification and, when ticked, sent to the student in one email. */
export async function sendPaymentPlanPdf(plan: StaffPlan, send: boolean): Promise<{ documentId: string; deliveryId: string | null; sent: boolean }> {
  const parts = await rpc<{ headerHtml: string; letterValues: Record<string, LetterValue> }>("qualification_letter_parts", { p_enrolment: plan.enrolmentId });
  const bytes = await renderLetterPdf(`Payment plan ${plan.courseCode ?? ""}`, parts.headerHtml, paymentPlanHtml(plan), parts.letterValues);
  return rpc("payment_plan_send", { p_plan: plan.id, p_content: base64(bytes), p_sha256: await sha256Hex(bytes), p_send: send });
}
