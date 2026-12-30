// APPLICATION-DATES (owner 2026-12-16): the stored documents that print a corrected date are made again here, from the stored template and the
// values as issued / signed, only the dates changed. Two checks before anything is saved: (1) made again with the dates as they stand, the
// document reads word for word like the stored copy; (2) made with the new date, only date words differ. Otherwise the difference is shown
// (DocumentDifference) and nothing is saved. The signing service's own record (its timestamps, stored file and certificate) is not touched.
// rule-policy: technical application-dates 2026-12-16 owner (APPLICATION-DATES): the page's fidelity check; the database checks the copy it replaces.
import { rtoZone } from "./brandText";
import type { ApplicationDetail } from "@/pages/agency/lib/portalApplications";
import type { StampField, StampSigner } from "../../supabase/functions/_shared/signing-pdf";
import { fromBase64, type AppDateRow, type AppDocKind } from "@/lib/applicationDates";
import { supabase } from "@/pages/admin/lib/supabase";

const TZ = rtoZone();
const DAY = 86_400_000;

export class DocumentDifference extends Error {
  readonly document: string; readonly before: string; readonly after: string; readonly stage: "current" | "new";
  constructor(document: string, before: string, after: string, stage: "current" | "new") {
    super(stage === "current"
      ? `The ${document.toLowerCase()} cannot be made again exactly as it is stored (its template or values changed since), so nothing was saved.`
      : `The ${document.toLowerCase()} would change in more than its dates, so nothing was saved.`);
    this.document = document; this.before = before; this.after = after; this.stage = stage;
  }
}

interface LetterSource {
  id: string; sha256: string; content: string; values: Record<string, string>;
  manual: Array<{ key: string; value?: string | null; mode?: string | null; raw?: string | null }>;
  template: { title: string | null; headerHtml: string | null; bodyHtml: string | null; footerHtml: string | null };
  signed: { sha256: string; content: string; reference: string; title: string; fields: StampField[]; recipients: StampSigner[] } | null;
  payment: { sha256: string; content: string; fields: Array<{ type: string; page: number; x: number; y: number; w: number; h: number; label: string; value: string }> } | null;
}
interface Sources {
  state: Record<string, string | null>;
  shifts: { submitted: number; offerSigned: number };
  letter: LetterSource | null;
  form: { version: number; fileName: string; sha256: string; content: string } | null;
}

/* ---------------------------------------------------------------- dates */
const wallClock = (ms: number) => {
  const parts = new Intl.DateTimeFormat("en-AU", { timeZone: TZ, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit", second: "2-digit" })
    .formatToParts(new Date(ms));
  const g = (t: string) => Number(parts.find((p) => p.type === t)?.value ?? 0);
  return Date.UTC(g("year"), g("month") - 1, g("day"), g("hour") % 24, g("minute"), g("second"));
};
/** The same Melbourne time of day, `days` calendar days later (or earlier). */
export function shiftZoned(iso: string | null | undefined, days: number): string | null {
  if (!iso || !days) return iso ?? null;
  const ms = Date.parse(iso);
  if (Number.isNaN(ms)) return iso;
  const frac = ((ms % 1000) + 1000) % 1000, base = ms - frac;
  const target = wallClock(base) + days * DAY;
  let guess = target - (wallClock(base) - base);
  guess = target - (wallClock(guess) - guess);
  return new Date(guess + frac).toISOString();
}
export const daysBetween = (fromIso: string, toIso: string) => Math.round((Date.parse(`${toIso.slice(0, 10)}T00:00:00Z`) - Date.parse(`${fromIso.slice(0, 10)}T00:00:00Z`)) / DAY);

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
type Parsed = { y: number; m: number; d: number; style: "dmy" | "iso" | "long"; pad: boolean; month: "full" | "short" };
function parseDateText(text: string): Parsed | null {
  const s = text.trim();
  let m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(s);
  if (m) return { y: +m[3], m: +m[2], d: +m[1], style: "dmy", pad: m[1].length === 2, month: "full" };
  m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(s);
  if (m) return { y: +m[1], m: +m[2], d: +m[3], style: "iso", pad: true, month: "full" };
  m = /^(\d{1,2}) ([A-Za-z]+) (\d{4})$/.exec(s);
  if (m) {
    const i = MONTHS.findIndex((n) => n.toLowerCase().startsWith(m![2].toLowerCase().slice(0, 3)));
    if (i >= 0) return { y: +m[3], m: i + 1, d: +m[1], style: "long", pad: m[1].length === 2, month: m[2].length <= 4 ? "short" : "full" };
  }
  return null;
}
function formatAs(p: Pick<Parsed, "style" | "pad" | "month">, iso: string) {
  const [y, mo, d] = iso.slice(0, 10).split("-").map(Number);
  const dd = p.pad ? String(d).padStart(2, "0") : String(d), mm = String(mo).padStart(2, "0");
  if (p.style === "iso") return `${y}-${mm}-${String(d).padStart(2, "0")}`;
  if (p.style === "long") return `${dd} ${p.month === "short" ? MONTHS[mo - 1].slice(0, 3) : MONTHS[mo - 1]} ${y}`;
  return `${dd}/${mm}/${y}`;
}
/** A date printed the way `old` is printed (DD/MM/YYYY when `old` is not a date). */
export const formatLike = (old: string, iso: string) => formatAs(parseDateText(old) ?? { style: "dmy", pad: true, month: "full" }, iso);
/** `old` moved by `days` days, printed the same way; unchanged when it is not a date. */
export function shiftLike(old: string, days: number): string {
  const p = parseDateText(old);
  if (!p || !days) return old;
  const t = new Date(Date.UTC(p.y, p.m - 1, p.d) + days * DAY).toISOString().slice(0, 10);
  return formatAs(p, t);
}

/* ---------------------------------------------------------------- the texts compared */
async function pdfWords(bytes: Uint8Array): Promise<string[]> {
  const [pdf, worker] = await Promise.all([import("pdfjs-dist/legacy/build/pdf.mjs"), import("pdfjs-dist/legacy/build/pdf.worker.min.mjs?url")]);
  pdf.GlobalWorkerOptions.workerSrc = worker.default;
  const task = pdf.getDocument({ data: bytes.slice() });
  try {
    const doc = await task.promise;
    const words: string[] = [];
    for (let n = 1; n <= doc.numPages; n++) {
      const content = await (await doc.getPage(n)).getTextContent();
      for (const item of content.items as Array<{ str?: string }>) if (item.str) words.push(...item.str.split(/\s+/).filter(Boolean));
    }
    return words;
  } finally { await task.destroy(); }
}
const MONTH_WORD = /^\(?(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*[).,;:]?$/i;
const WEEKDAY_WORD = /^\(?(mon|tue|wed|thu|fri|sat|sun)[a-z]*[).,;:]?$/i;
/** A word that is (part of) a date: 16/12/2026, 2026-12-16, 16, 16th, December, Dec, 2026, Monday. */
export const dateWord = (w: string) => /^\(?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4}[).,;:]?$/.test(w) || /^\(?\d{4}-\d{2}-\d{2}[).,;:]?$/.test(w)
  || /^\(?\d{1,2}(st|nd|rd|th)?[).,;:]?$/i.test(w) || /^\(?(19|20)\d{2}[).,;:]?$/.test(w) || MONTH_WORD.test(w) || WEEKDAY_WORD.test(w)
  || /^\(?\d{1,2}[/.-]\d{1,2}[/.-]\d{2,4},?$/.test(w);
/** Where two word lists first differ (null: the same); with datesOnly, differing date words are allowed. */
export function firstDifference(a: readonly string[], b: readonly string[], datesOnly: boolean): number | null {
  const n = Math.min(a.length, b.length);
  for (let i = 0; i < n; i++) if (a[i] !== b[i] && !(datesOnly && dateWord(a[i]) && dateWord(b[i]))) return i;
  return a.length === b.length ? null : n;
}
const around = (w: readonly string[], i: number) => `${i > 8 ? "… " : ""}${w.slice(Math.max(0, i - 8), i + 9).join(" ")}${i + 9 < w.length ? " …" : ""}`;
async function expectSame(document: string, before: Uint8Array, after: Uint8Array, datesOnly: boolean) {
  const [a, b] = await Promise.all([pdfWords(before), pdfWords(after)]);
  const i = firstDifference(a, b, datesOnly);
  if (i !== null) throw new DocumentDifference(document, around(a, i), around(b, i), datesOnly ? "new" : "current");
}

/* ---------------------------------------------------------------- the documents */
async function renderLetter(source: LetterSource, applicationId: string, values: Record<string, string>): Promise<Uint8Array> {
  const { buildLetterPdf, letterValues, loadLetterRegistry } = await import("@/lib/offerLetters");
  const [registry, live] = await Promise.all([loadLetterRegistry(), letterValues(applicationId)]);
  // The values as issued (stored printed text) over today's values; today's only for what the issue did not store (2nd course, extra fee rows).
  const stored = Object.fromEntries(Object.entries(values).map(([k, v]) => [k, { value: String(v ?? ""), raw: String(v ?? ""), source: "stored", missing: false }]));
  const courses = live.courses?.map((c, i) => (i === 0 ? { ...c, ...Object.fromEntries(Object.entries(stored).filter(([k]) => k in c)) } : c));
  // A detail typed on the letter (orientation date, OFFER-LETTER-OVERRIDES course values) prints as stored now (a corrected date wins).
  const manual = (source.manual ?? []).map((m) => ({ key: m.key, value: String(values[m.key] ?? "").trim() || (m.value ?? ""), mode: (m.mode ?? "letter") as "letter" | "source" | "blank", raw: m.raw ?? undefined }));
  // An optional detail printed blank at issue (the drawer's "leave blank" fills are not stored): blank again, never a missing marker.
  for (const [key, value] of Object.entries(values)) if (!String(value ?? "").trim() && !manual.some((m) => m.key === key)) manual.push({ key, value: "", mode: "blank", raw: undefined });
  const built = await buildLetterPdf({
    template: { title: source.template.title ?? "", headerHtml: source.template.headerHtml, bodyHtml: source.template.bodyHtml, footerHtml: source.template.footerHtml },
    registry, values: { ...live.values, ...stored }, courses, charges: live.charges, gst: Boolean(live.context.gst), manual, conditions: values["offer.conditions"] ?? "",
  });
  return built.bytes;
}
async function stampSigned(letter: Uint8Array, s: NonNullable<LetterSource["signed"]>, days: number) {
  const { stampDocument } = await import("../../supabase/functions/_shared/signing-pdf");
  const fields = s.fields.map((f) => (f.type === "date" && f.value ? { ...f, value: shiftLike(f.value, days) } : f));
  const recipients = s.recipients.map((r) => (r.signed_at ? { ...r, signed_at: shiftZoned(r.signed_at, days) } : r));
  return stampDocument(letter, { reference: s.reference, title: s.title, fields, recipients, incremental: false });
}
async function stampPayment(signed: Uint8Array, s: NonNullable<LetterSource["signed"]>, p: NonNullable<LetterSource["payment"]>) {
  const { stampDocument } = await import("../../supabase/functions/_shared/signing-pdf");
  const fields: StampField[] = p.fields.map((f) => ({ recipient_id: null, type: f.type, page: Number(f.page), x: Number(f.x), y: Number(f.y), w: Number(f.w), h: Number(f.h),
    value: f.value, done: true, label: f.label }));
  return fields.length ? stampDocument(signed, { reference: s.reference, title: s.title, fields, recipients: [], incremental: true }) : signed;
}

export interface RemadeDocument { document: AppDocKind; base: string; bytes: Uint8Array; values?: Record<string, string> }

/** Every stored document that prints the changed date, made again with the new date (checked word for word). */
export async function remakeDocuments(application: ApplicationDetail, row: AppDateRow, newIso: string): Promise<RemadeDocument[]> {
  const { data, error } = await supabase.rpc("application_date_sources", { p_application: application.id });
  if (error) throw new Error(error.message);
  const src = data as Sources;
  const need = new Set(row.documents.map((d) => d.document));
  const delta = row.value ? daysBetween(row.value, newIso) : 0;
  const out: RemadeDocument[] = [];

  if (need.has("application_form")) {
    if (!src.form) throw new Error("The signed application form is not stored any more. Open the dates again.");
    const { getSignedCopy, renderSignedApplicationPdf, shiftSignedCopy } = await import("@/pages/agency/lib/applicationPdf");
    const copy = await getSignedCopy(application.id);
    if (!copy) throw new Error("The signed application could not be read.");
    const current = await renderSignedApplicationPdf(application, copy);
    await expectSame("Signed application form", fromBase64(src.form.content), current, false);
    const next = await renderSignedApplicationPdf({ ...application, submittedAt: shiftZoned(application.submittedAt, delta) }, shiftSignedCopy(copy, delta, true));
    await expectSame("Signed application form", current, next, true);
    out.push({ document: "application_form", base: src.form.sha256, bytes: next });
  }

  const letter = src.letter;
  if ((need.has("offer_letter") || need.has("signed_offer") || need.has("payment_copy")) && !letter) throw new Error("The offer letter could not be read. Open the dates again.");
  const storedLetter = letter ? fromBase64(letter.content) : null;
  let letterNext: Uint8Array | null = null;
  if (need.has("offer_letter") && letter && storedLetter) {
    const current = await renderLetter(letter, application.id, letter.values);
    await expectSame("Offer letter", storedLetter, current, false);
    const patch: Record<string, string> = {};
    if (row.field === "offer_issued") {
      if (letter.values["offer.date"]) patch["offer.date"] = formatLike(letter.values["offer.date"], newIso);
      if (letter.values["offer.expiry_date"]) patch["offer.expiry_date"] = shiftLike(letter.values["offer.expiry_date"], delta);
    }
    if (row.field === "submitted" && letter.values["application.submitted_date"]) patch["application.submitted_date"] = formatLike(letter.values["application.submitted_date"], newIso);
    letterNext = await renderLetter(letter, application.id, { ...letter.values, ...patch });
    await expectSame("Offer letter", current, letterNext, true);
    out.push({ document: "offer_letter", base: letter.sha256, bytes: letterNext, values: patch });
  }
  let signedNext: Uint8Array | null = null;
  if (need.has("signed_offer") && letter?.signed && storedLetter) {
    const shown = src.shifts.offerSigned;
    const current = await stampSigned(storedLetter, letter.signed, shown);
    await expectSame("Signed offer letter", fromBase64(letter.signed.content), current, false);
    signedNext = await stampSigned(letterNext ?? storedLetter, letter.signed, shown + (row.field === "offer_signed" ? delta : 0));
    await expectSame("Signed offer letter", current, signedNext, true);
    out.push({ document: "signed_offer", base: letter.signed.sha256, bytes: signedNext });
  }
  if (need.has("payment_copy") && letter?.signed && letter.payment && signedNext) {
    const current = await stampPayment(fromBase64(letter.signed.content), letter.signed, letter.payment);
    await expectSame("Offer letter with the payment confirmed", fromBase64(letter.payment.content), current, false);
    const next = await stampPayment(signedNext, letter.signed, letter.payment);
    await expectSame("Offer letter with the payment confirmed", current, next, true);
    out.push({ document: "payment_copy", base: letter.payment.sha256, bytes: next });
  }
  for (const d of need) if (!out.some((o) => o.document === d)) throw new Error(`The ${d.replace(/_/g, " ")} could not be made again. Open the dates again.`);
  return out;
}
