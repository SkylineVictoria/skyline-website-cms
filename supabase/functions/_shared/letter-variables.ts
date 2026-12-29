// Offer letter (LOO) variables: {{group.key}} tokens with an optional |upper, |lower, |title or |raw modifier. Runtime-neutral (browser,
// Deno, Node tests). The registry itself (key -> label -> source -> format, required, aliases) lives in public.letter_variables and is
// served by letter_variable_registry(); this module scans templates against it, finds the old placeholders ($[field], {field:inline},
// [Page Number]) with a suggested variable for each, converts them, and turns a resolved value into what the PDF prints.
import { decodeEntities } from "./hr-template.ts";
import { formatPhone, isPhoneKey } from "./validation/phone.ts";

export type LetterGroup = "Student" | "Course" | "Fees" | "Agent / Agency" | "Application" | "Institute" | "Page" | "Scholarship" | "Completion" | "Student letter";
export interface LetterVariable {
  key: string;
  group: LetterGroup;
  label: string;
  description: string;
  sourceKind: "application" | "record" | "computed" | "course" | "intake" | "fee" | "agent" | "agency" | "institute" | "entered" | "render" | "question";
  source: string;
  format: "text" | "name" | "date" | "money" | "list" | "multiline" | "image";
  inputType: "text" | "date" | "money" | "textarea" | "email" | "tel";
  required: boolean;
  editableSource: boolean;
  aliases: string[];
  sample: string;
}
/** One application's value of a variable (application_letter_values). */
export interface LetterValue { value: string; raw: string; source: string; missing: boolean }
export const LETTER_GROUPS: readonly LetterGroup[] = ["Student", "Course", "Fees", "Agent / Agency", "Application", "Institute", "Page", "Scholarship", "Completion", "Student letter"];
export const LETTER_MODIFIERS = ["upper", "lower", "title", "raw"] as const;
export type LetterModifier = (typeof LETTER_MODIFIERS)[number];

/** {{ key }} or {{ key|modifier }}: up to 80 characters between the braces. */
export const CURLY_TOKEN = /\{\{\s*([^{}]{1,80}?)\s*\}\}/g;
const textOf = (html: string) => decodeEntities(String(html ?? "").replace(/<[^>]*>/g, ""));
export const parseCurly = (inner: string): { key: string; modifier: string | null } => {
  const [key, modifier] = inner.split("|").map((p) => p.trim().toLowerCase());
  return { key, modifier: modifier ?? null };
};

/* ------------------------------------------------------------------ blocks: packaged offers */
/**
 * {{#each courses}} ... {{/each}} repeats per course; {{#if multiple_courses}} ... {{/if}} prints only for more than one course;
 * {{#each other_fees}} ... {{/each}} repeats per row of Settings › Other fees and charges ({{charges.label}}, {{charges.amount}});
 * {{#if gst}} ... {{/if}} prints only when a fee line of the offer is taxable. Blocks are not nested.
 */
export const EACH_COURSES = "#each courses";
export const IF_MULTIPLE = "#if multiple_courses";
export const EACH_CHARGES = "#each other_fees";
export const IF_GST = "#if gst";
/** {{#if discount}} ... {{/if}}: inside {{#each courses}} printed only for a course with a discount; outside, when any course has one. */
export const IF_DISCOUNT = "#if discount";
const BLOCK_MARKER = /^\s*(#each courses|#each other_fees|\/each|#if multiple_courses|#if gst|#if discount|\/if)\s*$/i;
export const isBlockMarker = (inner: string) => BLOCK_MARKER.test(inner);
/** A course variable of the n-th course after the first is written key#n (course.name#1 is the second course's name). */
export const baseKey = (key: string) => key.split("#")[0];
export const courseIndexOf = (key: string) => { const n = Number(key.split("#")[1]); return Number.isInteger(n) && n > 0 ? n : 0; };
/** Variables of one row of Settings › Other fees and charges (repeated by {{#each other_fees}}). */
export const isChargeKey = (key: string) => /^charges\./.test(key);
/** Variables that belong to one course (repeated by {{#each courses}}). */
export const isCourseKey = (key: string) => /^(course|fees)\./.test(key) && key !== "fees.combined_total";
const courseLabel = (variable: LetterVariable, key: string) => (courseIndexOf(key) ? `${variable.label} (course ${courseIndexOf(key) + 1})` : variable.label);

/** The keys a template uses, in order of first use (modifiers and block markers left out). */
export function letterKeys(html: string): string[] {
  const seen: string[] = [];
  for (const m of textOf(html).matchAll(CURLY_TOKEN)) {
    if (isBlockMarker(m[1])) continue;
    const { key } = parseCurly(m[1]);
    if (!seen.includes(key)) seen.push(key);
  }
  return seen;
}

/** Where a marker sits: its table row or paragraph when it is alone there (removed with it), else the marker itself. */
function markerSpan(html: string, at: number, length: number): { start: number; end: number } {
  const own = (open: string, close: string) => {
    const start = html.lastIndexOf(open, at);
    if (start < 0 || html.lastIndexOf(close, at) > start) return null;
    const end = html.indexOf(close, at + length);
    if (end < 0) return null;
    const inner = textOf(html.slice(start, end + close.length)).replace(/\s/g, "");
    return inner === textOf(html.slice(at, at + length)).replace(/\s/g, "") ? { start, end: end + close.length } : null;
  };
  return own("<tr", "</tr>") ?? own("<p", "</p>") ?? own("<div", "</div>") ?? { start: at, end: at + length };
}
function nextMarker(html: string, from: number, name: RegExp): { at: number; length: number } | null {
  name.lastIndex = from;
  const m = name.exec(html);
  return m ? { at: m.index, length: m[0].length } : null;
}
/**
 * The template as printed for an application with `courseCount` courses: each {{#each courses}} block once per course (its course and
 * fee variables of the n-th course written key#n), {{#if multiple_courses}} blocks kept only for more than one course. With one course
 * (or none) the letter reads exactly as without the blocks.
 */
export interface LetterBlockExtras {
  charges?: number; gst?: boolean;
  /** Per course, in order: whether it has a discount ({{#if discount}}); absent = no discount. */
  discounts?: readonly boolean[];
}
const CLOSE_IF = /\{\{\s*\/if\s*\}\}/gi;
/** Every {{#if <name>}} ... {{/if}} of `html` kept (without its markers) or removed, their rows / paragraphs with them. */
function resolveIf(html: string, open: RegExp, keep: boolean): string {
  let out = html;
  for (let guard = 0; guard < 200; guard++) {
    const start = nextMarker(out, 0, open);
    if (!start) break;
    const close = nextMarker(out, start.at + start.length, CLOSE_IF);
    if (!close) { out = out.slice(0, start.at) + out.slice(start.at + start.length); continue; }
    const a = markerSpan(out, start.at, start.length), b = markerSpan(out, close.at, close.length);
    out = out.slice(0, a.start) + (keep ? out.slice(a.end, b.start) : "") + out.slice(b.end);
  }
  return out;
}
const OPEN_DISCOUNT = /\{\{\s*#if discount\s*\}\}/gi;
export function expandLetterBlocks(html: string, courseCount: number, extras: LetterBlockExtras = {}): string {
  const count = Math.max(1, Math.floor(courseCount) || 1);
  const discounts = extras.discounts ?? [];
  let out = String(html ?? "");
  const openEach = /\{\{\s*#each courses\s*\}\}/gi, closeEach = /\{\{\s*\/each\s*\}\}/gi;
  for (let guard = 0; guard < 50; guard++) {
    const open = nextMarker(out, 0, openEach);
    if (!open) break;
    const close = nextMarker(out, open.at + open.length, closeEach);
    if (!close) { out = out.slice(0, open.at) + out.slice(open.at + open.length); continue; }
    const a = markerSpan(out, open.at, open.length), b = markerSpan(out, close.at, close.length);
    const inner = out.slice(a.end, b.start);
    // The n-th copy keeps its {{#if discount}} rows only when the n-th course has a discount (settled here, before the generic {{/if}} passes).
    const copies = Array.from({ length: count }, (_, n) => {
      const own = resolveIf(inner, OPEN_DISCOUNT, discounts[n] === true);
      return n === 0 ? own : own.replace(/\{\{\s*([a-z]+\.[a-z_]+)(\s*\|[^{}]*)?\s*\}\}/g,
        (whole, key: string, mod: string | undefined) => (isCourseKey(key) ? `{{${key}#${n}${mod ?? ""}}}` : whole));
    });
    out = out.slice(0, a.start) + copies.join("") + out.slice(b.end);
  }
  // {{#if discount}} outside a courses block: kept when any course has a discount.
  out = resolveIf(out, OPEN_DISCOUNT, discounts.some(Boolean));
  // {{#each other_fees}}: once per row (none: the block goes); the n-th copy's charges.* variables are written key#n.
  const rows = Math.max(0, Math.floor(extras.charges ?? 1));
  const openCharges = /\{\{\s*#each other_fees\s*\}\}/gi;
  for (let guard = 0; guard < 50; guard++) {
    const open = nextMarker(out, 0, openCharges);
    if (!open) break;
    const close = nextMarker(out, open.at + open.length, closeEach);
    if (!close) { out = out.slice(0, open.at) + out.slice(open.at + open.length); continue; }
    const a = markerSpan(out, open.at, open.length), b = markerSpan(out, close.at, close.length);
    const inner = out.slice(a.end, b.start);
    const copies = Array.from({ length: rows }, (_, n) => (n === 0 ? inner : inner.replace(/\{\{\s*([a-z]+\.[a-z_]+)(\s*\|[^{}]*)?\s*\}\}/g,
      (whole, key: string, mod: string | undefined) => (isChargeKey(key) ? `{{${key}#${n}${mod ?? ""}}}` : whole))));
    out = out.slice(0, a.start) + copies.join("") + out.slice(b.end);
  }
  // {{#if gst}}: kept only when a fee line is taxable; {{#if multiple_courses}}: only for more than one course.
  out = resolveIf(out, /\{\{\s*#if gst\s*\}\}/gi, extras.gst === true);
  out = resolveIf(out, /\{\{\s*#if multiple_courses\s*\}\}/gi, count > 1);
  return out;
}
/** The values with the 2nd, 3rd... row of Settings › Other fees and charges added as charges.label#1, charges.amount#1... */
export function withChargeValues(values: Record<string, LetterValue>, charges: ReadonlyArray<Record<string, LetterValue>> = []): Record<string, LetterValue> {
  const out: Record<string, LetterValue> = { ...values };
  charges.forEach((row, n) => { if (n > 0) for (const [key, value] of Object.entries(row)) out[`${key}#${n}`] = value; });
  return out;
}
/** The application's values with the 2nd, 3rd... course's course and fee variables added as key#1, key#2... */
export function withCourseValues(values: Record<string, LetterValue>, courses: ReadonlyArray<Record<string, LetterValue>> = []): Record<string, LetterValue> {
  const out: Record<string, LetterValue> = { ...values };
  courses.forEach((course, n) => { if (n > 0) for (const [key, value] of Object.entries(course)) out[`${key}#${n}`] = value; });
  return out;
}

const norm = (text: string) => text.toLowerCase().replace(/[^a-z0-9]+/g, "");
/** The registry variable an old placeholder name stands for (by key, label or alias), if one does. */
export function suggestVariable(name: string, registry: readonly LetterVariable[]): LetterVariable | undefined {
  const n = norm(name);
  if (!n) return undefined;
  // LETTER-UNKNOWN-VARIABLE (2026-12-29): a staff variable has no group in its key (first_name, current_date), so the last part is the key itself.
  return registry.find((v) => norm(v.key) === n || norm(v.key.split(".").pop() ?? "") === n || norm(v.label) === n || v.aliases.some((a) => norm(a) === n))
    ?? registry.find((v) => norm(`${v.group}${v.label}`) === n);
}

export interface UnmappedToken {
  /** As written in the template: {{foo.bar}}, $[dogField], {example2:inline}, [Page Number]. */
  token: string;
  kind: "unknown" | "modifier" | "legacy";
  /** The variable it probably means (one-click conversion), when there is one. */
  suggestion?: LetterVariable;
}
/**
 * The tokens that do not map to the registry: an unknown {{key}} or |modifier, the old $[field] and {field:inline} placeholders, and an
 * old [Variable] whose name is a registry alias. Other text in square brackets stays text. The same rules as letter_template_unmapped().
 */
export function unmappedTokens(html: string, registry: readonly LetterVariable[]): UnmappedToken[] {
  const text = textOf(html);
  const keys = new Set(registry.map((v) => v.key));
  const out = new Map<string, UnmappedToken>();
  for (const m of text.matchAll(CURLY_TOKEN)) {
    if (isBlockMarker(m[1])) continue;
    const { key, modifier } = parseCurly(m[1]);
    const token = `{{${m[1].trim()}}}`;
    // DYNAMIC-DOCUMENTS: {{x_...}} is the document's own question to staff (letter-questions.ts), answered before the letter is made.
    if (!keys.has(key) && /^x_[a-z_]+$/.test(key)) continue;
    if (!keys.has(key)) out.set(token, { token, kind: "unknown", suggestion: suggestVariable(key.replace(/^[a-z]+\./, ""), registry) ?? suggestVariable(key, registry) });
    else if (modifier !== null && !(LETTER_MODIFIERS as readonly string[]).includes(modifier) && !PICTURE_HEIGHT.test(modifier)) out.set(token, { token, kind: "modifier", suggestion: registry.find((v) => v.key === key) });
  }
  for (const m of text.matchAll(/\$\[([^[\]]{1,80})\]/g)) out.set(`$[${m[1]}]`, { token: `$[${m[1]}]`, kind: "legacy", suggestion: suggestVariable(m[1], registry) });
  for (const m of text.matchAll(/\{([A-Za-z][A-Za-z0-9_ ]{0,60}):inline\}/g)) out.set(`{${m[1]}:inline}`, { token: `{${m[1]}:inline}`, kind: "legacy", suggestion: suggestVariable(m[1], registry) });
  for (const m of text.matchAll(/(?:^|[^$])\[([^[\]\n]{1,80})\]/g)) {
    const n = norm(m[1]);
    const hit = registry.find((v) => v.aliases.some((a) => norm(a) === n));
    if (hit) out.set(`[${m[1]}]`, { token: `[${m[1]}]`, kind: "legacy", suggestion: hit });
  }
  return [...out.values()];
}

const escapeRegExp = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** Replaces every occurrence of an old token with {{key}} (also when Word split it across tags, e.g. "$[dog<b>Field</b>]"). */
export function replaceToken(html: string, token: string, key: string): string {
  const pattern = [...token].map((ch) => escapeRegExp(ch)).join("(?:<[^>]*>)*");
  const guard = token.startsWith("[") ? "(?<!\\$)" : "";
  return html.replace(new RegExp(guard + pattern, "g"), `{{${key}}}`);
}

/** The text a value prints with a modifier. Names are Title Case already (|raw prints what the source holds). */
export function applyModifier(value: LetterValue | undefined, modifier: string | null): string {
  if (!value) return "";
  const text = modifier === "raw" ? value.raw : value.value;
  if (modifier === "upper") return text.toUpperCase();
  if (modifier === "lower") return text.toLowerCase();
  if (modifier === "title") return text.toLowerCase().replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return text;
}

/** Offer conditions as printed: one per line, numbered when there are several; "Nil" when there are none. */
export function conditionsText(conditions: string): string {
  const lines = String(conditions ?? "").split(/\r?\n/).map((l) => l.replace(/^\s*(?:[-•*]|\d+[.)])\s*/, "").trim()).filter(Boolean);
  if (!lines.length || (lines.length === 1 && /^nil$/i.test(lines[0]))) return "Nil";
  return lines.length === 1 ? lines[0] : lines.map((l, i) => `${i + 1}. ${l}`).join("\n");
}

export const INITIALS_LINE = "Student initials: ____________";

const MONTHS = ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"];
/**
 * A value typed in the drawer as the letter prints it, with the same rules as the database (application_letter_values): a date
 * (YYYY-MM-DD from the date input) in the institute's format, an amount as AUD$1,234.00, a name in Title Case.
 */
export function formatTyped(variable: Pick<LetterVariable, "format">, input: string, dateFormat = "DD/MM/YYYY"): string {
  const text = String(input ?? "").trim();
  if (!text) return "";
  if (variable.format === "date") {
    const m = text.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (!m) return text;
    const [y, mo, d] = [Number(m[1]), Number(m[2]), Number(m[3])];
    if (dateFormat === "D Month YYYY") return `${d} ${MONTHS[mo - 1]} ${y}`;
    if (dateFormat === "DD Mon YYYY") return `${String(d).padStart(2, "0")} ${MONTHS[mo - 1].slice(0, 3)} ${y}`;
    return `${String(d).padStart(2, "0")}/${String(mo).padStart(2, "0")}/${y}`;
  }
  if (variable.format === "money") {
    const n = Number(text.replace(/^(AUD)?\$?\s*/i, "").replace(/,/g, ""));
    return Number.isFinite(n) && n >= 0 ? `AUD$${n.toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 })}` : text;
  }
  if (variable.format === "name") return text.toLowerCase().replace(/\s+/g, " ").replace(/(^|[\s'-])(\p{L})/gu, (_, a: string, b: string) => a + b.toUpperCase());
  return text;
}

export type ManualMode = "letter" | "source" | "blank";
/** A detail staff filled by hand for one letter. */
export interface ManualFill { key: string; value: string; mode: ManualMode; /** The date as entered (yyyy-mm-dd), for the orientation date. */ raw?: string }

/** A picture variable's height modifier: |h42 ... |h200 (points). */
export const PICTURE_HEIGHT = /^h(\d{2,3})$/;
export const DEFAULT_PICTURE_HEIGHT = 42;

export type CurlyResolution =
  | { kind: "image"; src: string; height: number }
  | { kind: "value"; text: string }
  | { kind: "missing"; key: string; label: string }
  | { kind: "page" | "total" };

/**
 * How the PDF builder resolves {{key|modifier}} for one letter: page numbers per page; the initials line; offer conditions; a value from
 * the application unless staff overrode it for this letter; a blank when an optional detail was left blank on purpose; otherwise
 * missing (printed as [Label] on a yellow mark, and Send stays disabled).
 */
export function letterResolver(registry: readonly LetterVariable[], values: Record<string, LetterValue>, manual: readonly ManualFill[], conditions: string, sample = false) {
  const byKey = new Map(registry.map((v) => [v.key, v]));
  const fills = new Map(manual.map((m) => [m.key, m]));
  return (key: string, modifier: string | null): CurlyResolution => {
    const spec = byKey.get(baseKey(key));
    if (!spec) return sample && /^x_[a-z_]+$/.test(key) ? { kind: "value", text: values[key]?.value ?? "[Answered by staff]" } : { kind: "missing", key, label: key };
    if (key === "page.number") return { kind: "page" };
    if (key === "page.total") return { kind: "total" };
    if (key === "student.initial_line") return { kind: "value", text: INITIALS_LINE };
    if (spec.format === "image") {
      const src = values[key] && !values[key].missing ? values[key].value : "";
      const h = PICTURE_HEIGHT.exec(modifier ?? "");
      if (src) return { kind: "image", src, height: Math.min(200, Math.max(10, h ? Number(h[1]) : DEFAULT_PICTURE_HEIGHT)) };
      if (fills.get(key)?.mode === "blank" || sample) return { kind: "value", text: "" };
      return { kind: "missing", key, label: spec.label };
    }
    if (key === "offer.conditions") return { kind: "value", text: applyModifier({ value: conditionsText(conditions), raw: conditions, source: "", missing: false }, modifier) };
    const fill = fills.get(key);
    if (fill && fill.mode !== "blank" && fill.value.trim()) return { kind: "value", text: applyModifier({ value: fill.value.trim(), raw: fill.value.trim(), source: "", missing: false }, modifier) };
    const value = values[key];
    // PHONE-AU follow-up: a phone from the record (application_letter_values gives it as stored) prints formatted ("0412 345 678").
    if (value && !value.missing) return { kind: "value", text: applyModifier(isPhoneKey(key) ? { ...value, value: formatPhone(value.value) } : value, modifier) };
    if (fill?.mode === "blank" && !spec.required) return { kind: "value", text: "" };
    if (sample) return { kind: "value", text: applyModifier({ value: spec.sample, raw: spec.sample, source: "", missing: false }, modifier) };
    return { kind: "missing", key, label: courseLabel(spec, key) };
  };
}

/** One missing detail: the full key (course variables of the 2nd, 3rd... course end in #1, #2...), its variable, the label shown. */
export interface MissingDetail { key: string; variable: LetterVariable; value: LetterValue | undefined; label: string }
/** The details a template (blocks already expanded) needs that the application does not have (render / entered variables never are). */
export function missingDetails(html: string, registry: readonly LetterVariable[], values: Record<string, LetterValue>): MissingDetail[] {
  const byKey = new Map(registry.map((v) => [v.key, v]));
  return letterKeys(html).flatMap((key) => {
    const variable = byKey.get(baseKey(key));
    if (!variable || variable.sourceKind === "render" || variable.sourceKind === "entered") return [];
    const value = values[key];
    return !value || value.missing ? [{ key, variable, value, label: courseLabel(variable, key) }] : [];
  });
}

/* ------------------------------------------------------------------ OFFER-AUTOFILL (owner, 2026-12-07) */
/** The one detail staff enter on an offer letter (also course.orientation#n inside a course block). */
export const isOrientationKey = (key: string) => baseKey(key) === "course.orientation";
/**
 * A missing detail that keeps Send disabled: every course / intake / fee value the letter prints, and every required one. An optional
 * detail the source does not have (e.g. middle name) prints blank. The same rule as portal_offer_letter_issue_template.
 */
export function offerDetailBlocks(detail: Pick<MissingDetail, "key" | "variable">): boolean {
  const { key, variable } = detail;
  // rule-policy: technical offer-autofill 2026-12-07 owner (OFFER-AUTOFILL): no pay-more answer, only the orientation date is entered, course / fee values come from LMS; fixed, no configurable value.
  return variable.required || ["course", "intake", "fee"].includes(variable.sourceKind) || /^(course|fees)\./.test(baseKey(key));
}
/**
 * OFFER-LETTER-OVERRIDES (owner 2026-12-21: "missing course data must never block sending an offer letter"): a course / intake / fee
 * value (or one worked out from them) that its source does not have is typed in the drawer for this offer letter only: stored on the
 * letter (manual_values), printed in it, never written to the course. Student / application values keep their own rules. The same rule
 * as portal_offer_letter_issue_template.
 */
export function offerDetailTypable(detail: Pick<MissingDetail, "key" | "variable">): boolean {
  const { key, variable } = detail;
  // rule-policy: technical offer-letter-overrides 2026-12-21 owner (OFFER-LETTER-OVERRIDES): which missing values are typed for one letter; fixed, no configurable value.
  return !isOrientationKey(key) && (["course", "intake", "fee", "computed", "question"].includes(variable.sourceKind) || /^(course|fees)\./.test(baseKey(key)));
}
/** The plain value a typed detail is stored as: an amount as 1250.00, a date as yyyy-mm-dd, a CRICOS code in capitals, text trimmed. */
export function overrideRaw(variable: Pick<LetterVariable, "format">, key: string, input: string): string {
  const text = String(input ?? "").trim();
  if (variable.format === "money") return text.replace(/^(AUD)?\s*\$?\s*/i, "").replace(/,/g, "");
  if (baseKey(key) === "course.cricos") return text.toUpperCase();
  return text;
}
/** The message under a typed detail ("" when it is fine); the database checks it again. */
export function overrideError(variable: Pick<LetterVariable, "format" | "label">, key: string, input: string): string {
  const raw = overrideRaw(variable, key, input);
  // rule-policy: technical offer-letter-overrides 2026-12-21 owner (OFFER-LETTER-OVERRIDES): the same checks as the course fields; fixed, no configurable value.
  if (!raw) return `Enter the ${variable.label.toLowerCase()}.`;
  if (variable.format === "money") return /^\d{1,7}(\.\d{1,2})?$/.test(raw) && Number(raw) <= 1000000 ? "" : "Enter an amount in dollars, e.g. 1250.00.";
  if (variable.format === "date") return /^\d{4}-\d{2}-\d{2}$/.test(raw) && !Number.isNaN(Date.parse(`${raw}T00:00:00Z`)) ? "" : "Enter a date.";
  if (baseKey(key) === "course.cricos") return /^[0-9]{6}[A-Z]$/.test(raw) ? "" : "A CRICOS course code is six digits and a letter, e.g. 112739C.";
  if (baseKey(key) === "course.code") return raw.length <= 30 ? "" : "A course code is at most 30 characters.";
  return raw.length <= (variable.format === "multiline" ? 2000 : 200) ? "" : "This is too long.";
}
/** A typed detail as the letter prints it (the drawer's preview and the PDF): the same formatting as the database. */
export function overrideFill(variable: Pick<LetterVariable, "format">, key: string, input: string, dateFormat = "DD/MM/YYYY"): ManualFill {
  const raw = overrideRaw(variable, key, input);
  return { key, value: formatTyped(variable, raw, dateFormat), raw, mode: "letter" };
}
/**
 * The orientation date check (dates as yyyy-mm-dd; today in the institution's time zone): required, not in the past, strictly before the
 * first course start date. Returns the message shown under the field, or "" when the date is fine. The database checks it again.
 */
export function orientationError(iso: string, today: string, firstStart: string | null | undefined, dateFormat = "DD/MM/YYYY"): string {
  const value = String(iso ?? "").trim();
  if (!value) return "Enter the orientation date.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value) || Number.isNaN(Date.parse(`${value}T00:00:00Z`))) return "Enter the orientation date as a date.";
  if (value < today) return `The orientation date cannot be in the past (today is ${formatTyped({ format: "date" }, today, dateFormat)}).`;
  const start = String(firstStart ?? "").slice(0, 10);
  if (/^\d{4}-\d{2}-\d{2}$/.test(start) && value >= start) return `The orientation date must be before the course start date (${formatTyped({ format: "date" }, start, dateFormat)}).`;
  return "";
}

/** What still blocks Send: required details without a value, and optional ones neither filled nor ticked to leave blank. */
export function blockingDetails(missing: readonly MissingDetail[], manual: readonly ManualFill[]): MissingDetail[] {
  const fills = new Map(manual.map((m) => [m.key, m]));
  return missing.filter(({ key, variable }) => {
    const fill = fills.get(key);
    if (fill && fill.mode !== "blank" && fill.value.trim()) return false;
    if (fill?.mode === "blank" && !variable.required) return false;
    return true;
  });
}
