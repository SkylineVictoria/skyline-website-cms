// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): the calls of the Student Support Register. Every read and write goes through the support_case_* database functions, which check
// the person, the organisation, the status and the reasons again; the words and the exports are in studentSupportCore.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): calls only; the rules are in the database and on All rules.
import { supabase } from "@/pages/admin/lib/supabase";
import { announceDataChanged } from "@/lib/liveData";
import type { TicketAttachment, TicketCategory } from "@/lib/supportTickets";
import type { CaseDetail, CaseOptions, CaseRow, ExportData, Filters, LinkSource, MyCase, Person, SupportArea, WaitingRequest } from "./studentSupportCore";
export * from "./studentSupportCore";

async function call<T>(name: string, args: Record<string, unknown> = {}, write = false): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message || "That could not be done.");
  if (write) announceDataChanged();
  return data as T;
}
export const listCases = (filters: Filters) => call<{ today: string; cases: CaseRow[]; waiting: number }>("support_cases_list", { p_filters: filters });
export const caseStaff = () => call<Person[]>("support_case_staff");
export const caseQueue = () => call<WaitingRequest[]>("support_case_queue");
export const caseOptions = (student: string) => call<CaseOptions>("support_case_options", { p_student: student });
export const caseDetail = (id: string) => call<CaseDetail>("support_case_detail", { p_id: id });
export const caseOf = (source: LinkSource, id: string) => call<{ can: boolean; case: { id: string; caseNo: string } | null }>("support_case_of", { p_source: source, p_id: id });
export const createCase = (p: Record<string, unknown>) => call<{ id: string; caseNo: string }>("support_case_create", { p }, true);
export const linkCase = (caseId: string, source: LinkSource, id: string) => call<void>("support_case_link", { p_case: caseId, p_source: source, p_source_id: id }, true);
export const unlinkCase = (link: string, reason: string) => call<void>("support_case_unlink", { p_link: link, p_reason: reason }, true);
export const notSupport = (ticket: string, category: TicketCategory) => call<void>("support_case_not_support", { p_ticket: ticket, p_category: category }, true);
export const changeCase = (id: string, p: Record<string, unknown>, reason: string) => call<void>("support_case_change", { p_id: id, p, p_reason: reason || null }, true);
export const saveEntry = (p: Record<string, unknown>) => call<string>("support_case_entry", { p }, true);
export const closeCase = (id: string, outcome: string, shared: boolean, email: boolean) => call<void>("support_case_close", { p_id: id, p_outcome: outcome, p_shared: shared, p_email: email }, true);
export const reopenCase = (id: string, reason: string) => call<void>("support_case_reopen", { p_id: id, p_reason: reason }, true);
export const replyInCase = (id: string, ticket: string, body: string, attachments: TicketAttachment[]) => call<void>("support_case_reply", { p_case: id, p_ticket: ticket, p_body: body, p_attachments: attachments }, true);
/** The rows of an export; the database writes the export down first (who, when, the filters). */
export const exportCases = (kind: "excel" | "pdf" | "case_pdf", filters: Filters, id?: string) => call<ExportData>("support_case_export", { p_kind: kind, p_filters: filters, p_case: id ?? null });
export const myCases = () => call<MyCase[]>("my_support_cases");
export const askForSupport = (areas: SupportArea[], subject: string, body: string, attachments: TicketAttachment[]) => call<{ id: string; ref: string }>("student_support_request", { p_areas: areas, p_subject: subject, p_body: body, p_attachments: attachments }, true);
