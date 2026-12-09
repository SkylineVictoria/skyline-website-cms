// INDUCTION-ONLINE (owner 2026-12-08): the student's online induction (portal dialog), the staff panel and the induction form template.
// The database decides who may sign and what is stored (public.induction_form / induction_submit / induction_office_use_save ...,
// migration 20261208160000_online_induction). The signed 4-page PDF is built here from the values the database returns, with the
// letterhead of the offer letters (the shared document engine), one engine section per page, merged and numbered "PAGE n OF N".
import { supabase } from "@/pages/admin/lib/supabase";
import { toBase64, type InductionContent, type InductionDetails, type InductionForm, type InductionMedia, type InductionOffice, type InductionOshc, type InductionStep } from "@/lib/inductionPdf";

export * from "@/lib/inductionPdf";

export interface InductionMine { applicationId: string; reference: string | null; status: string; course: string | null; todo: boolean; done: boolean; signedAt: string | null; afterSteps: InductionStep[] | null }
export interface InductionTemplate { version: number; content: InductionContent; headerHtml: string | null; footerHtml: string | null; defaultHeaderHtml: string; savedBy: string | null; savedAt: string; canEdit: boolean; used: number }
export interface InductionFile { name: string; content: string }

async function rpc<T>(name: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}

export const inductionForm = (applicationId: string) => rpc<InductionForm>("induction_form", { p_application: applicationId });
export const inductionMine = () => rpc<InductionMine[]>("induction_mine");
export const inductionTemplate = () => rpc<InductionTemplate>("induction_template_get");
export const saveInductionTemplate = (baseVersion: number, content: InductionContent, headerHtml: string | null, footerHtml: string | null) =>
  rpc<InductionTemplate>("induction_template_save", { p_base_version: baseVersion, p_content: content, p_header_html: headerHtml, p_footer_html: footerHtml });
export const sendInductionLink = (applicationId: string) => rpc<{ email: string; state: string; link: string }>("induction_send_link", { p_application: applicationId });
export const requestInductionChange = (applicationId: string, note: string) => rpc<{ taskId: string }>("induction_change_request", { p_application: applicationId, p_note: note });
export const withdrawMediaConsent = (applicationId: string, choice: "publications" | "events", noticeOn: string, note: string) =>
  rpc<{ choice: string }>("induction_media_consent_withdraw", { p_application: applicationId, p_choice: choice, p_notice_on: noticeOn, p_note: note || null });
export const closeInductionTask = (taskId: string, note: string) => rpc<void>("qualification_task_close", { p_task: taskId, p_reference: null, p_note: note || null });

export interface InductionAnswers { oshc: InductionOshc; topicsConfirmed: boolean; cctvAcknowledged: boolean; media: InductionMedia }
export function submitInduction(input: { form: InductionForm; answers: InductionAnswers; signature: string; pdf: Uint8Array; oshcCard: InductionFile | null; photo: InductionFile | null }) {
  return rpc<{ status: string; label: string; submissionId: string }>("induction_submit", {
    p_application: input.form.applicationId, p_template_version: input.form.template.version, p_signed_on: input.form.today,
    p_answers: input.answers, p_signature: input.signature,
    p_pdf: { name: "induction.pdf", content: toBase64(input.pdf) }, p_oshc_card: input.oshcCard, p_photo: input.photo,
  });
}
export const saveInductionOfficeUse = (applicationId: string, office: InductionOffice, pdf: Uint8Array) =>
  rpc<{ revision: number }>("induction_office_use_save", {
    p_application: applicationId, p_sms_by: office.smsBy || null, p_sms_on: office.smsOn || null, p_prisms_by: office.prismsBy || null, p_prisms_on: office.prismsOn || null,
    p_pdf: { name: "induction.pdf", content: toBase64(pdf) },
  });

/**
 * INDUCTION-OSHC (owner 2026-12-09): reads the student's OSHC certificate with the document reader (document-classify, purpose
 * induction-oshc; the file is not stored there). The values come back for review; "" where nothing was read.
 */
export interface OshcRead { type: string; mismatch: boolean; fields: { provider: string; policyNumber: string; memberName: string; coverType: string; start: string; expiry: string } }
export async function readOshcCertificate(applicationId: string, file: File): Promise<OshcRead> {
  const body = new FormData();
  body.append("applicationId", applicationId);
  body.append("purpose", "induction-oshc");
  body.append("file", file);
  const { data, error } = await supabase.functions.invoke<OshcRead & { error?: string }>("document-classify", { body });
  if (error) {
    const context = (error as { context?: Response }).context;
    const detail = context && typeof context.json === "function" ? await context.json().catch(() => null) as { error?: string } | null : null;
    throw new Error(detail?.error || "We couldn't read the certificate right now. Try again, or enter the details yourself.");
  }
  if (!data?.fields) throw new Error("We couldn't read the certificate right now. Try again, or enter the details yourself.");
  return data;
}

export async function fileToInductionFile(file: File): Promise<InductionFile> {
  return { name: file.name.slice(0, 200), content: toBase64(new Uint8Array(await file.arrayBuffer())) };
}
