/**
 * TRAINER-PAY-INVOICES (owner 2026-12-22): read a trainer's invoice for the hours billed, the invoice number and the total.
 * The PDF's text is read in the browser (pdf.js); a scanned image has no text, so staff type the hours. What was read is shown
 * for staff to confirm or correct before it is saved.
 */

export interface InvoiceRead { hours: number | null; number: string | null; amount: number | null; how: string }

const num = (s: string) => Number(s.replace(/,/g, ""));
// rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
const okHours = (h: number) => Number.isFinite(h) && h > 0 && h <= 2000;

/** The hours, invoice number and total from an invoice's text lines. */
export function readInvoiceText(lines: string[]): InvoiceRead {
  const text = lines.map((l) => l.replace(/\s+/g, " ").trim()).filter(Boolean);
  const all = text.join("\n");
  const number = all.match(/invoice\s*(?:no\.?|number|num|#)\s*[:#-]?\s*([A-Z0-9][A-Z0-9/-]{1,30})/i)?.[1] ?? null;
  const amountM = all.match(/(?:total\s*(?:amount\s*)?(?:due|payable)?|amount\s*due|balance\s*due)\s*(?:\(?aud\)?)?\s*[:-]?\s*(?:aud\s*)?\$?\s*([\d,]+\.\d{2})/i);
  const amount = amountM ? num(amountM[1]) : null;
  // 1. A stated total: "Total hours: 20", "Hours worked 20", "Total billable hours 20.5"
  for (const l of text) {
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
    const m = l.match(/(?:total\s*(?:billable\s*)?(?:hours|hrs)|(?:hours|hrs)\s*(?:worked|total|billed|claimed)|billable\s*hours)\s*[:=-]?\s*(\d{1,4}(?:\.\d{1,2})?)\b/i);
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
    if (m && okHours(num(m[1]))) return { hours: num(m[1]), number, amount, how: `Read “${l}”` };
  }
  // 2. Line items: "5 hrs", "5.5 hours" (not a rate such as "$50/hr" or "50 per hour")
  let sum = 0; let n = 0;
  for (const l of text) {
    if (/total/i.test(l)) continue;
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
    for (const m of l.matchAll(/(\$\s*)?(\d{1,3}(?:\.\d{1,2})?)\s*(?:hrs?|hours?)\b(?!\s*rate)/gi)) {
      const before = l.slice(0, m.index ?? 0);
      if (m[1] || /\/\s*$/.test(before) || /per\s*$/i.test(before) || /rate\s*[:=-]?\s*$/i.test(before)) continue;
      const h = num(m[2]);
      // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
      if (okHours(h)) { sum += h; n += 1; }
    }
  }
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
  if (n) return { hours: Math.round(sum * 100) / 100, number, amount, how: n === 1 ? "Read from one line" : `Added up ${n} lines` };
  // 3. A table with an "Hours" / "Qty" column: the numbers under it on the lines below, up to a total line.
  const head = text.findIndex((l) => /\b(hours|hrs|qty|quantity)\b/i.test(l) && /\b(description|item|date|rate|amount|unit)\b/i.test(l));
  if (head >= 0) {
    const cols = text[head].split(" ");
    const col = cols.findIndex((c) => /^(hours|hrs|qty|quantity)$/i.test(c));
    let s = 0; let k = 0;
    for (const l of text.slice(head + 1)) {
      if (/total|subtotal|gst/i.test(l)) break;
      const nums = l.match(/\d{1,4}(?:\.\d{1,2})?(?![\d.]*\s*%)/g) ?? [];
      // the hours are the first plain number that is not a date or money (no $ and no 2-decimal price at the end)
      // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
      const cand = nums.map(num).filter((x, i) => okHours(x) && !(i === nums.length - 1 && nums.length > 1));
      if (col >= 0 && cand.length) { s += cand[0]; k += 1; }
    }
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
    if (k) return { hours: Math.round(s * 100) / 100, number, amount, how: `Added up the ${text[head].match(/hours|hrs|qty|quantity/i)?.[0]} column (${k} lines)` };
  }
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
  return { hours: null, number, amount, how: "No hours found on the invoice" };
}

/** The text lines of a PDF (items on the same baseline joined, top to bottom). Empty for a scanned image. */
// rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
export async function pdfTextLines(file: Blob, maxPages = 5): Promise<string[]> {
  const [lib, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  lib.GlobalWorkerOptions.workerSrc = worker.default;
  const task = lib.getDocument({ data: new Uint8Array(await file.arrayBuffer()) });
  const doc = await task.promise;
  const out: string[] = [];
  try {
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
    for (let p = 1; p <= Math.min(doc.numPages, maxPages); p++) {
      const content = await (await doc.getPage(p)).getTextContent();
      const rows = new Map<number, { x: number; s: string }[]>();
      for (const it of content.items as { str?: string; transform?: number[] }[]) {
        if (!it.str || !it.transform) continue;
        const y = Math.round(it.transform[5] / 3) * 3;
        rows.set(y, [...(rows.get(y) ?? []), { x: it.transform[4], s: it.str }]);
      }
      for (const y of [...rows.keys()].sort((a, b) => b - a)) out.push(rows.get(y)!.sort((a, b) => a.x - b.x).map((r) => r.s).join(" "));
    }
  } finally { void task.destroy().catch(() => undefined); }
  return out;
}

export async function readInvoice(file: File): Promise<InvoiceRead> {
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
  if (file.type !== "application/pdf" && !/\.pdf$/i.test(file.name)) return { hours: null, number: null, amount: null, how: "Not a PDF: type the hours from the invoice" };
  try {
    const lines = await pdfTextLines(file);
    // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
    if (!lines.join("").trim()) return { hours: null, number: null, amount: null, how: "The PDF is a scan with no text: type the hours from the invoice" };
    return readInvoiceText(lines);
  // rule-policy: technical trainer-pay-invoices 2026-12-22 owner (TRAINER-PAY-INVOICES): reading an invoice; staff confirm what was read; no configurable value.
  } catch { return { hours: null, number: null, amount: null, how: "The PDF could not be read: type the hours from the invoice" }; }
}
