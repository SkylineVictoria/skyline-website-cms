// STUDENT-PAYMENTS (owner 2026-12-09): the invoice, receipt and credit note PDFs in the SLIT letterhead (the offer letters' engine): student,
// course, CoE / Qualification, lines with their own GST, due date, amount, paid, credited, balance and the payment options (Pay online link,
// bank details from Business Rules › Finance & Payments). Built in the browser from public.student_invoice_document / payment_receipt_document
// (and finance_credit_note_admin for a credit note).
// PAYMENT-CHARTS (owner 2026-12-09): GST per fee line (each item's own GST, never one rate for the invoice); the initial fees invoice prints its
// two lines (Application / Enrolment fee, Material fee) as the database wrote them; credit notes applied are shown; no cash (staff record only
// exceptional bank transfers or EFTPOS).
import type { CreditNoteRecord, InvoiceDocument, ReceiptDocument } from "@/lib/studentPayments";
import type { LetterValue } from "../../supabase/functions/_shared/letter-variables";
import { methodLabel, money, statusLabel } from "@/lib/studentPaymentsRules";

const esc = (value: unknown) => String(value ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/\{\{/g, "{ {");
/** DD/MM/YYYY, as the rest of the app. */
const auDate = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "—";
};
const p = (html: string, style = "") => `<p${style ? ` style="${style}"` : ""}>${html}</p>`;
const cell = (html: string, style = "") => `<td style="border:0.75pt solid #808080;padding:3pt 5pt;vertical-align:top;${style}">${html}</td>`;
const head = (text: string, style = "") => cell(`<strong>${esc(text)}</strong>`, `background-color:#eef4fc;${style}`);
const right = "text-align:right";
const CREDIT_KIND: Record<string, string> = {
  correction: "Correction", conditional_waiver: "Fee waived", reduction: "Fee reduction", refund: "Refund", write_off: "Write-off",
};

function partiesTable(doc: InvoiceDocument): string {
  const v = doc.invoice, q = doc.qualification;
  const qual = q ? [q.type ? `${q.type}${q.type === "CoE" && q.coeNumber ? ` ${q.coeNumber}` : q.type === "VoE" && q.voeNumber ? ` ${q.voeNumber}` : ""}` : "", q.startDate ? `${auDate(q.startDate)} – ${auDate(q.endDate)}` : ""].filter(Boolean).join(" · ") : "";
  return `<table style="width:100%;border:0.75pt solid #808080"><tr>${head("Student")}${head("Course")}</tr><tr>`
    + cell(`${esc(doc.student.name)}${doc.student.number ? `<br>Student ID ${esc(doc.student.number)}` : ""}${doc.student.address ? `<br>${esc(doc.student.address)}` : ""}${doc.student.email ? `<br>${esc(doc.student.email)}` : ""}`)
    + cell(`${esc([v.courseCode, v.courseTitle].filter(Boolean).join(" "))}${qual ? `<br>${esc(qual)}` : ""}${doc.instalment ? `<br>${esc(doc.instalment.planName)}` : ""}`)
    + `</tr></table>`;
}

/** $9,500 or $9,500.50: whole dollars without cents, as the plan's fee box. */
const dollars = (cents: number) => `$${(cents / 100).toLocaleString("en-AU", { minimumFractionDigits: cents % 100 ? 2 : 0, maximumFractionDigits: 2 })}`;

/**
 * INVOICE-SCHOLARSHIP-SUMMARY (owner 2026-12-18): one summary block above the lines when the student's plan has a scholarship:
 * "Tuition $9,500 · Scholarship −$1,500 · Total payable $8,000" (the plan's fee box). Nothing for an invoice without one.
 */
export function scholarshipSummaryHtml(doc: Pick<InvoiceDocument, "planSummary">): string {
  const s = doc.planSummary;
  if (!s || !(s.scholarshipCents > 0)) return "";
  return `<table style="width:100%;border:0.75pt solid #808080"><tr>${cell(`Tuition ${dollars(s.tuitionCents)} · Scholarship −${dollars(s.scholarshipCents)} · <strong>Total payable ${dollars(s.totalPayableCents)}</strong>`, "background-color:#f5f8fc")}</tr></table>`
    + p("", "margin-bottom:6pt");
}

/** The invoice body as HTML for the letter engine. Each line prints its own GST; the total GST is the sum of the lines. */
export function invoiceHtml(doc: InvoiceDocument): string {
  const v = doc.invoice;
  const items = v.items.filter((i) => !i.waived);
  const gstCents = items.reduce((s, i) => s + (i.gstCents ?? 0), 0);
  const credited = v.creditedCents ?? 0;
  const gstLine = gstCents > 0 ? `GST included ${money(gstCents)}` : "GST-free";
  const bank = doc.bank.accountName && doc.bank.bsb && doc.bank.accountNumber
    ? `Bank transfer: ${esc(doc.bank.accountName)} · BSB ${esc(doc.bank.bsb)} · Account ${esc(doc.bank.accountNumber)} · Reference: ${esc(v.number ?? "")}`
    : "";
  const settled = !v.isVoid && v.totalCents > 0 && v.balanceCents === 0;
  return [
    p(`<strong style="font-size:16pt">${v.isVoid ? "VOID – " : ""}TAX INVOICE${settled ? " – PAID" : ""}</strong>`, "margin-bottom:2pt"),
    p(`Invoice ${esc(v.number ?? "")} · Issued ${esc(auDate(v.date))} · <strong>Due ${esc(auDate(v.dueDate))}</strong>`, "margin-bottom:2pt"),
    v.description ? p(esc(v.description), "margin-bottom:8pt;font-size:9.5pt") : p("", "margin-bottom:6pt"),
    partiesTable(doc),
    p("", "margin-bottom:6pt"),
    scholarshipSummaryHtml(doc),
    `<table style="width:100%;border:0.75pt solid #808080"><tr>${head("Description", "width:60%")}${head("GST", `${right};width:20%`)}${head("Amount", `${right};width:20%`)}</tr>`
      + items.map((i) => `<tr>${cell(esc(i.description))}${cell(i.gstCents > 0 ? `${money(i.gstCents)} incl.` : "GST-free", right)}${cell(money(i.totalCents), right)}</tr>`).join("")
      + `<tr>${cell(`<strong>Total</strong> <span style="font-size:8.5pt">(${esc(gstLine)})</span>`)}${cell(gstCents > 0 ? money(gstCents) : "", right)}${cell(`<strong>${money(v.totalCents)}</strong>`, right)}</tr>`
      + `<tr>${cell("Paid")}${cell("", right)}${cell(money(v.paidCents), right)}</tr>`
      + (credited > 0 ? `<tr>${cell("Credit notes applied")}${cell("", right)}${cell(`-${money(credited)}`, right)}</tr>` : "")
      + `<tr>${cell("<strong>Balance due</strong>")}${cell("", right)}${cell(`<strong>${money(v.isVoid ? 0 : v.balanceCents)}</strong>`, right)}</tr></table>`,
    v.allocations.length ? p(`Payments received: ${v.allocations.map((a) => `${esc(auDate(a.paidAt))} ${money(a.amountCents)}${a.receiptNumber ? ` (receipt ${esc(a.receiptNumber)})` : ""}`).join("; ")}`, "font-size:9pt;margin-top:4pt") : "",
    doc.instalment ? p(`Status: ${esc(statusLabel(doc.instalment.status))}`, "font-size:9pt") : "",
    settled || v.isVoid ? "" : [
      p("<strong>Payment options</strong>", "margin-top:10pt;margin-bottom:2pt"),
      doc.payLink ? p(`Pay online by card: ${esc(doc.payLink)} (sign in to the student portal › Fees & payments › Pay now)`, "font-size:9.5pt") : "",
      bank ? p(bank, "font-size:9.5pt") : "",
    ].join(""),
    p("Fees are charged under your written agreement and the Fees and Refund Policy. GST is shown for each line; tuition for accredited training is GST-free.", "font-size:8.5pt;margin-top:8pt;color:#555555"),
  ].join("");
}

/** The receipt body as HTML for the letter engine. */
export function receiptHtml(doc: ReceiptDocument): string {
  const y = doc.payment;
  return [
    p(`<strong style="font-size:16pt">RECEIPT</strong>`, "margin-bottom:2pt"),
    p(`Receipt ${esc(y.receiptNumber ?? "")} · ${esc(auDate(y.paidAt))}`, "margin-bottom:8pt"),
    p(`Received from <strong>${esc(doc.student.name)}</strong>${doc.student.number ? ` (Student ID ${esc(doc.student.number)})` : ""}${doc.course.code ? ` for ${esc([doc.course.code, doc.course.title].filter(Boolean).join(" "))}` : ""}.`),
    `<table style="width:100%;border:0.75pt solid #808080"><tr>${head("Applied to", "width:75%")}${head("Amount", `${right};width:25%`)}</tr>`
      + doc.allocations.map((a) => `<tr>${cell(`Invoice ${esc(a.invoiceNumber ?? "")}${a.dueDate ? ` (due ${esc(auDate(a.dueDate))})` : ""}`)}${cell(money(a.amountCents), right)}</tr>`).join("")
      + (doc.unallocatedCents > 0 ? `<tr>${cell("Credit on account (applied to the next instalment)")}${cell(money(doc.unallocatedCents), right)}</tr>` : "")
      + (y.refundedCents > 0 ? `<tr>${cell("Refunded")}${cell(`-${money(y.refundedCents)}`, right)}</tr>` : "")
      + `<tr>${cell("<strong>Amount received</strong>")}${cell(`<strong>${money(y.amountCents)}</strong>`, right)}</tr></table>`,
    p(`Method: ${esc(methodLabel(y.method))}${y.reference ? ` · Reference ${esc(y.reference)}` : ""}`, "font-size:9.5pt;margin-top:6pt"),
  ].join("");
}

/** A credit note body: the note against the invoice it credits (same student and course block as the invoice). */
export function creditNoteHtml(note: CreditNoteRecord, doc: InvoiceDocument): string {
  const applied = note.status === "applied";
  return [
    p(`<strong style="font-size:16pt">${applied ? "" : "DRAFT – "}ADJUSTMENT NOTE (CREDIT NOTE)</strong>`, "margin-bottom:2pt"),
    p(`Credit note ${esc(note.number ?? "(not numbered yet)")}${note.appliedAt ? ` · ${esc(auDate(note.appliedAt))}` : ""} · against invoice ${esc(note.invoiceNumber ?? "")}`, "margin-bottom:8pt"),
    partiesTable(doc),
    p("", "margin-bottom:6pt"),
    `<table style="width:100%;border:0.75pt solid #808080"><tr>${head("Description", "width:75%")}${head("Amount", `${right};width:25%`)}</tr>`
      + `<tr>${cell(`${esc(CREDIT_KIND[note.kind] ?? note.kind)}: ${esc(note.reason)}`)}${cell(`-${money(note.amountCents)}`, right)}</tr>`
      + `<tr>${cell(`Invoice ${esc(note.invoiceNumber ?? "")} total`)}${cell(money(note.invoiceTotalCents), right)}</tr>`
      + `<tr>${cell("<strong>Invoice balance after credits</strong>")}${cell(`<strong>${money(doc.invoice.isVoid ? 0 : doc.invoice.balanceCents)}</strong>`, right)}</tr></table>`,
    p("The credit reduces the invoice above. Fees are charged under your written agreement and the Fees and Refund Policy.", "font-size:8.5pt;margin-top:8pt;color:#555555"),
  ].join("");
}

/** A document on the SLIT letterhead (the offer letters' engine), built in the browser. */
export async function renderLetterPdf(title: string, headerHtml: string, bodyHtml: string, values: Record<string, LetterValue>): Promise<Uint8Array> {
  const [{ buildLetterPdf, loadLetterRegistry }, { inductionRegistry }] = await Promise.all([import("@/lib/offerLetters"), import("@/lib/inductionPdf")]);
  const registry = inductionRegistry(await loadLetterRegistry().catch(() => []), values);
  const result = await buildLetterPdf({ template: { title, headerHtml, bodyHtml, footerHtml: null }, registry, values });
  if (result.unsupported) throw new Error(`The document has characters the PDF cannot print: ${result.unsupported}`);
  return result.bytes;
}

export const buildInvoicePdf = (doc: InvoiceDocument) => renderLetterPdf(`Invoice ${doc.invoice.number ?? ""}`, doc.headerHtml, invoiceHtml(doc), doc.letterValues);
export const buildReceiptPdf = (doc: ReceiptDocument) => renderLetterPdf(`Receipt ${doc.payment.receiptNumber ?? ""}`, doc.headerHtml, receiptHtml(doc), doc.letterValues);
export const buildCreditNotePdf = (note: CreditNoteRecord, doc: InvoiceDocument) =>
  renderLetterPdf(`Credit note ${note.number ?? ""}`, doc.headerHtml, creditNoteHtml(note, doc), doc.letterValues);
