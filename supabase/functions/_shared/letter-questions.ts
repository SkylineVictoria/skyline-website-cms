import { answerProblem, answerText, readForm, sampleAnswer, type AddedField, type FormDelta } from "./document-form.ts";
import type { LetterVariable } from "./letter-variables.ts";

// DYNAMIC-DOCUMENTS release 4 (owner 2026-12-24): the questions a letter asks staff before it is made (offer letters, student letters, staff
// offers, contracts and other written documents). A question stands in the wording as {{x_key}}, and its label and type are the document's
// form (hr.sign_templates.form), so the wording, the question and the PDF are one version. The database keeps the two in step
// (hr.letter_questions_sync) and checks every answer (hr.letter_answers). Pure and shared: screens, Edge Functions and tests.
// rules-register: DYNAMIC-DOCUMENTS (fixedRules.ts)

export const isQuestionKey = (key: string) => /^x_[a-z_]+$/.test(key);
export const QUESTION_TYPES = ["text", "long_text", "number", "date", "yes_no", "choice"] as const;
/** Letters Skyline makes by itself, with nobody there to answer a question. */
// rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): letters made without staff ask nothing; no configurable value.
export const takesQuestions = (t: { kind?: string | null; category: string; system_key?: string | null }) =>
  t.kind === "text" && t.category !== "application_form" && t.category !== "scholarship_letter" && t.system_key !== "acm_agreement_extension_letter" && t.system_key !== "staff_registration_form";

const VOID = new Set(["br", "hr", "img", "col", "wbr", "input"]);
/** The blocks of a document's HTML, outermost elements only (joined again they are the same HTML). */
export function topBlocks(html: string): string[] {
  const out: string[] = [];
  let depth = 0, start = 0;
  for (const m of html.matchAll(/<(\/?)([a-zA-Z][a-zA-Z0-9]*)\b(?:[^>"']|"[^"]*"|'[^']*')*?(\/?)>/g)) {
    const at = m.index ?? 0, end = at + m[0].length, tag = m[2].toLowerCase();
    if (VOID.has(tag) || m[3]) continue;
    if (!m[1]) { if (depth === 0 && at > start) { out.push(html.slice(start, at)); start = at; } depth += 1; continue; }
    depth = Math.max(0, depth - 1);
    if (depth === 0) { out.push(html.slice(start, end)); start = end; }
  }
  if (start < html.length) out.push(html.slice(start));
  return out;
}
const plain = (html: string) => html.replace(/<br\s*\/?>/gi, " ").replace(/<[^>]+>/g, "").replace(/&nbsp;|\u00a0/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim();
const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
const token = (key: string) => new RegExp(`\\{\\{\\s*${key}\\s*(\\|[^{}]*)?\\}\\}`, "i");
const lineOf = (f: Pick<AddedField, "key" | "label">) => `${f.label.replace(/\s+/g, " ").trim().replace(/[:?]$/, (c) => (c === "?" ? "?" : ""))}${/\?$/.test(f.label.trim()) ? "" : ":"} {{${f.key}}}`;
/** The question's own line ("Label: answer"), as the Fields screen writes it. */
export const questionLine = (f: AddedField) => { const words = lineOf(f), cut = words.lastIndexOf(" {{"); return `<p><strong>${escape(words.slice(0, cut))}</strong>${f.type === "long_text" ? "<br>" : " "}{{${f.key}}}</p>`; };
const isOwnLine = (block: string, f: AddedField) => plain(block).replace(/\{\{\s*/g, "{{").replace(/\s*\}\}/g, "}}") === lineOf(f);

export interface LetterPart { id: string; label: string; /** The block the question's line comes after. */ after: number }
const CLOSING = /^(yours (sincerely|faithfully|truly)|(kind |warm |best )?regards|sincerely|signed|signature|\{\{[a-z.]*(signatory|signature)|for and on behalf)/i;
/** Where a question's line can stand: after each paragraph, or at the end of each headed part of a long document. Never inside a repeated or conditional block. */
export function letterParts(html: string): LetterPart[] {
  const blocks = topBlocks(html), all: (LetterPart & { heading: boolean })[] = [];
  let open = 0;
  blocks.forEach((b, i) => {
    const words = plain(b);
    open += (b.match(/\{\{\s*#/g) ?? []).length - (b.match(/\{\{\s*\//g) ?? []).length;
    if (open > 0 || !words) return;
    const bold = /^<p\b[^>]*>\s*(<[^>]+>\s*)*<strong>[^<]{3,80}<\/strong>\s*(<\/[^>]+>\s*)*$/i.test(b);
    all.push({ id: `after ${i + 1}`, label: words.length > 60 ? `${words.slice(0, 57)}…` : words, after: i, heading: /^<h[1-4]\b/i.test(b) || bold });
  });
  const end = all.findIndex((p, i) => i > 0 && CLOSING.test(p.label));
  const usable = all.filter((p, i) => end < 0 || i < end);
  if (usable.length <= 30) return usable.map(({ id, label, after }) => ({ id, label, after }));
  const heads = usable.filter((p) => p.heading).slice(0, 29);
  return heads.map((h, i) => { const next = usable.filter((p) => p.after < (heads[i + 1]?.after ?? Infinity)); return { id: h.id, label: h.label, after: next[next.length - 1].after }; });
}

interface Bare { html: string; parts: LetterPart[]; /** Where each question's own line stood. */ own: Map<string, string> }
/** The document without the questions' own lines, its parts, and the part each line stood in. */
function bare(html: string, form: FormDelta | null): Bare {
  const kept: string[] = [], stood: [string, number][] = [];
  for (const b of topBlocks(html)) {
    const f = form?.added.find((x) => isOwnLine(b, x));
    if (f) stood.push([f.key, kept.length - 1]); else kept.push(b);
  }
  const text = kept.join(""), parts = letterParts(text);
  return { html: text, parts, own: new Map(stood.map(([k, at]) => [k, ([...parts].reverse().find((p) => p.after <= at) ?? parts[0])?.id ?? ""])) };
}
export const partsOf = (html: string, form: FormDelta | null): LetterPart[] => bare(html, form).parts;
/** The stored form with each question's step set to where it stands now, and the questions that stand inside a sentence. */
export function placedForm(html: string, form: FormDelta): { form: FormDelta; inSentence: string[] } {
  const b = bare(html, form), blocks = topBlocks(b.html);
  const inSentence = form.added.filter((f) => !b.own.has(f.key)).map((f) => f.key);
  const stepOf = (key: string) => { const at = blocks.findIndex((x) => token(key).test(x)); return ([...b.parts].reverse().find((p) => p.after <= at) ?? b.parts[0])?.id ?? "after 1"; };
  return { form: { ...form, added: form.added.map((f) => ({ ...f, step: b.own.get(f.key) ?? stepOf(f.key) })) }, inSentence };
}
/** The wording with the questions of `after`: a new one gets its own line in its part, a removed one's line goes, a renamed or moved one's line follows. */
export function placeQuestions(html: string, before: FormDelta | null, after: FormDelta | null): string {
  const b = bare(html, before), blocks = topBlocks(b.html);
  for (const f of before?.added ?? []) {
    if (b.own.has(f.key) || after?.added.some((a) => a.key === f.key) || !token(f.key).test(b.html)) continue;
    throw new Error(`“${f.label}” stands inside a sentence. Take {{${f.key}}} out of the wording in Edit; the question goes with it.`);
  }
  const mine = (after?.added ?? []).filter((f) => !token(f.key).test(b.html));
  const lines = new Map<number, string>();
  for (const f of mine) { const at = (b.parts.find((p) => p.id === f.step) ?? b.parts[b.parts.length - 1])?.after ?? blocks.length - 1; lines.set(at, (lines.get(at) ?? "") + questionLine(f)); }
  return (lines.get(-1) ?? "") + blocks.map((x, i) => x + (lines.get(i) ?? "")).join("");
}

/** What the answers print, and the questions still to answer ("" problems are left out). The database checks the same (hr.letter_answers). */
export function letterAnswers(form: unknown, answers: Record<string, unknown>): { values: Record<string, string>; problems: Record<string, string>; missing: string[] } {
  const values: Record<string, string> = {}, problems: Record<string, string> = {}, missing: string[] = [];
  for (const f of readForm(form)?.added ?? []) {
    const why = answerProblem(f, answers[f.key], true);
    if (why) { problems[f.key] = why; missing.push(f.label); } else values[f.key] = answerText(f, answers[f.key]);
  }
  return { values, problems, missing };
}
/** Made-up answers for a preview. */
export const sampleAnswers = (form: unknown): Record<string, string> => Object.fromEntries((readForm(form)?.added ?? []).map((f) => [f.key, answerText(f, sampleAnswer(f))]));
/** The questions of a letter; one just written in the wording ({{x_...}}) is a text question until it is saved and set up under Fields. */
const questionsOf = (form: unknown, html: string): AddedField[] => {
  const saved = readForm(form)?.added ?? [];
  const fresh = [...new Set([...html.matchAll(/\{\{\s*(x_[a-z_]+)/g)].map((m) => m[1]))].filter((k) => !saved.some((f) => f.key === k));
  return [...saved, ...fresh.map((key): AddedField => ({ key, label: key.slice(2).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), type: "text", required: true, step: "after 1", by: "staff" }))];
};
/** The questions as variables of a letter, so the letter builder, the variable check and the preview know them. */
export const questionVariables = (form: unknown, html = ""): LetterVariable[] => questionsOf(form, html).map((f) => ({
  key: f.key, group: "Application", label: f.label, description: "Staff answer it before the letter is made.", sourceKind: "question", source: "Question to staff",
  format: f.type === "long_text" ? "multiline" : "text", inputType: f.type === "long_text" ? "textarea" : "text", required: true, editableSource: false, aliases: [], sample: answerText(f, sampleAnswer(f)),
}));
