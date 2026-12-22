/**
 * INVOICE-READ (owner 2026-12-22, "i really dont want text boxes ... let system generate functionality in such a way its filled easily"):
 * the ASQA (ARC) and Department of Education (CARC) invoices are text PDFs; their invoice number, amount payable and due date are read
 * from the PDF's text in the browser (pdf.js), never typed. Pure parser here; the reader of the file is in the drawer.
 */
const MONTHS = ["january", "february", "march", "april", "may", "june", "july", "august", "september", "october", "november", "december"];
const pad = (n: number) => String(n).padStart(2, "0");

/** A date as YYYY-MM-DD from "15 August 2026", "15 Aug 2026", "15/08/2026", "15-08-26" or "2026-08-15"; "" when none. */
export function readDate(s: string): string {
  const t = s.trim();
  let m = t.match(/^(\d{4})-(\d{2})-(\d{2})/);
  if (m) return `${m[1]}-${m[2]}-${m[3]}`;
  m = t.match(/^(\d{1,2})[\s-]+([A-Za-z]{3,9})[\s,-]+(\d{4})/);
  if (m) { const i = MONTHS.findIndex((x) => x.startsWith(m![2].toLowerCase().slice(0, 3))); if (i >= 0) return `${m[3]}-${pad(i + 1)}-${pad(Number(m[1]))}`; }
  m = t.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2,4})/);
  if (m) { const y = m[3].length === 2 ? `20${m[3]}` : m[3]; const d = Number(m[1]), mo = Number(m[2]); if (mo >= 1 && mo <= 12 && d >= 1 && d <= 31) return `${y}-${pad(mo)}-${pad(d)}`; }
  return "";
}

export interface InvoiceRead { invoice_no: string; amount: string; due_on: string; issuer: string }

const DATE = String.raw`(\d{4}-\d{2}-\d{2}|\d{1,2}[\s-]+[A-Za-z]{3,9}[\s,-]+\d{4}|\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4})`;
const MONEY = String.raw`\$?\s*([\d]{1,3}(?:,\d{3})*(?:\.\d{2})|\d+\.\d{2})`;

/** Invoice number, amount payable (largest "total / amount due / payable" figure), due date and issuer from the invoice text. */
export function parseInvoice(text: string): InvoiceRead {
  const t = text.replace(/\s+/g, " ");
  const no = t.match(/(?:tax\s+)?invoice\s*(?:no\.?|number|#|num)\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]{2,30})/i)
    ?? t.match(/(?:reference|ref\.?|document)\s*(?:no\.?|number)?\s*[:#]?\s*([A-Z0-9][A-Z0-9/-]{3,30})/i);
  const amounts = [...t.matchAll(new RegExp(String.raw`(?:total\s*(?:amount)?\s*(?:due|payable|aud|inc(?:l|luding)?\.?\s*gst)?|amount\s*(?:due|payable)|balance\s*due|please\s*pay)\s*[:(AUD)]*\s*` + MONEY, "gi"))]
    .map((m) => Number(m[1].replace(/,/g, ""))).filter((n) => n > 0);
  const due = t.match(new RegExp(String.raw`(?:due\s*date|payment\s*due|due\s*by|pay\s*by|due)\s*[:]?\s*` + DATE, "i"));
  // rule-policy: technical invoice-read 2026-12-22 owner (INVOICE-READ): the two issuers of the yearly charges; no configurable value.
  const issuer = /australian skills quality authority|asqa/i.test(t) ? "ASQA" : /department of education|education\.gov\.au/i.test(t) ? "Department of Education" : "";
  return { invoice_no: no?.[1] ?? "", amount: amounts.length ? Math.max(...amounts).toFixed(2) : "", due_on: due ? readDate(due[1]) : "", issuer };
}
