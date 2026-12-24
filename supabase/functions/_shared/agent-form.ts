// DYNAMIC-DOCUMENTS release 3 (owner 2026-12-24): the agent application form, the agreement and the referee check form on the shared engine
// (document-form.ts). Skyline's own questions come from the onboarding registry; what a document version adds is printed on pages of its own
// after the document's pages and is an ordinary field of the signing request (key x_...), so a request already sent never changes.
// No form (null) leaves every field, page and byte as it was. Pure: the Edge Function, the browser and the offline tests share it.
import { AGENT_ONBOARDING_FIELDS, answerKey, groupOf, type OnboardingDoc, type OnboardingRole, type PlacedField } from "./agent-onboarding.ts";
import { answerProblem, answerText, conditionHolds, readForm, type AddedField, type FormDelta, type FormStep } from "./document-form.ts";

/** An added answer on these documents: up to this many characters (it is printed in a box of the page). */
export const AGENT_ANSWER_MAX = 1000, AGENT_TEXT_MAX = 150;
export const AGENT_DOC_OF_KEY: Readonly<Record<string, OnboardingDoc>> = { agent_application_form: "form", agent_agreement: "agreement", agent_referee_check_form: "referee" };

/** The steps a new question can join, by document (the application form's are the wizard's own). */
export const AGENT_STEPS: Readonly<Record<OnboardingDoc, readonly FormStep[]>> = {
  form: [{ id: "business", label: "Business", anchor: "agent_legal_entity" }, { id: "references", label: "References", anchor: "ref1_contact_name" }, { id: "contact", label: "Contact and office", anchor: "contact_given_name" },
    { id: "agency", label: "Your agency", anchor: "litigation_involved" }],
  agreement: [{ id: "agreement", label: "Agreement details", anchor: "agent_organisation_name" }],
  referee: [{ id: "referee", label: "Referee", anchor: "referee_organisation" }],
};
const stepOf = (doc: OnboardingDoc, key: string): string => doc !== "form" ? AGENT_STEPS[doc][0].id : /^(agent_legal_entity|agent_trading_name|agent_agency_name|agent_abn|agent_year_founded|agent_gst_registered|agent_registration_number)$/.test(key) ? "business"
  : /^(contact_|office_|agent_website$|agent_fax$)/.test(key) ? "contact" : /^ref[12]_/.test(key) ? "references" : "agency";

/** Skyline's own questions of a document, as form sections (one question per answer: a pair of tick boxes is one Yes / No). */
export function agentSections(doc: OnboardingDoc): { title: string; fields: { name: string; label: string; type: string; required?: boolean; options?: string[] }[] }[] {
  const out = AGENT_STEPS[doc].map((s) => ({ id: s.id, title: s.label, fields: [] as { name: string; label: string; type: string; required?: boolean; options?: string[] }[] }));
  for (const [key, f] of Object.entries(AGENT_ONBOARDING_FIELDS)) {
    if (f.doc !== doc) continue;
    const group = groupOf(key), name = answerKey(key), list = out.find((s) => s.id === stepOf(doc, name))!.fields;
    if (list.some((x) => x.name === name)) continue;
    list.push(group ? { name, label: f.label.replace(/:\s*(Yes|No)$/i, ""), type: "radio", options: ["Yes", "No"], required: f.required === true } : { name, label: f.label, type: f.type, required: f.required === true });
  }
  return out.map(({ title, fields }) => ({ title, fields }));
}

/** Where the printed words of a renamed or removed question are on the document's own pages (fractions of the page, from the top left). */
export interface PrintedSpot { name: string; page: number; x: number; y: number; w: number; h: number; color: string }
export interface AgentForm extends FormDelta { printed: { source: string; spots: PrintedSpot[] } | null }
export function readAgentForm(raw: unknown): AgentForm | null {
  const f = readForm(raw);
  if (!f) return null;
  const p = (raw as { printed?: { source?: unknown; spots?: unknown } }).printed;
  return { ...f, printed: p && typeof p.source === "string" && Array.isArray(p.spots) ? { source: p.source, spots: p.spots as PrintedSpot[] } : null };
}

/** The document's own fields less the removed questions, with the changed labels and required marks. */
export function applyAgentForm<T extends { key: string; label: string; required: boolean }>(fields: readonly T[], form: FormDelta | null): T[] {
  if (!form) return fields as T[];
  const removed = new Set(form.removed);
  return fields.filter((f) => !removed.has(answerKey(f.key))).map((f) => {
    const c = form.changed[answerKey(f.key)];
    if (!c) return f;
    const group = groupOf(f.key);
    return { ...f, ...(c.label ? { label: group ? `${c.label}: ${group.answer === "YES" ? "Yes" : "No"}`.slice(0, 120) : c.label.slice(0, 120) } : {}), ...(c.required !== undefined ? { required: c.required } : {}) };
  });
}
/** What the signing request keeps of the form: the added questions and the changed words (null = nothing changed). */
export interface RequestForm { added: AddedField[]; labels: Record<string, string>; help: Record<string, string> }
export function requestForm(...forms: (FormDelta | null)[]): RequestForm | null {
  const used = forms.filter((f): f is FormDelta => !!f);
  if (!used.length) return null;
  const added: AddedField[] = [], labels: Record<string, string> = {}, help: Record<string, string> = {};
  for (const f of used) {
    for (const a of f.added) if (!added.some((x) => x.key === a.key)) added.push(a);
    for (const [k, c] of Object.entries(f.changed)) { if (c.label) labels[k] = c.label; if (c.help) help[k] = c.help; }
  }
  return { added, labels, help };
}
export function readRequestForm(raw: unknown): RequestForm {
  const r = (raw && typeof raw === "object" ? raw : {}) as Partial<RequestForm>;
  return { added: readForm({ added: r.added })?.added ?? [], labels: r.labels ?? {}, help: r.help ?? {} };
}
/** The added questions of a request that its signer answers in the form (a signature is given once, at the end). */
export const askedOf = (form: RequestForm | null | undefined) => (form?.added ?? []).filter((f) => f.by !== "staff" && f.type !== "signature");

/** Answers by question for conditions: YES / NO as the added questions' Yes / No. */
export const conditionValues = (answers: Record<string, unknown>): Record<string, unknown> => Object.fromEntries(Object.entries(answers).map(([k, v]) => [k, v === "YES" ? "Yes" : v === "NO" ? "No" : v]));
/** Why an added answer cannot be accepted on these documents ("" = fine). */
export function agentAnswerProblem(f: AddedField, value: unknown): string {
  const why = answerProblem(f, value);
  const most = f.type === "text" ? AGENT_TEXT_MAX : AGENT_ANSWER_MAX;
  return why || (String(value ?? "").trim().length > most ? `Keep it to ${most} characters.` : "");
}
/** The problems of the added questions given (key -> message), only those whose condition holds. */
export function addedProblems(added: readonly AddedField[], answers: Record<string, unknown>): Record<string, string> {
  const out: Record<string, string> = {}, values = conditionValues(answers);
  for (const f of added) { if (!conditionHolds(f.showIf, values)) continue; const why = agentAnswerProblem(f, answers[f.key]); if (why) out[f.key] = why; }
  return out;
}

/* ------------------------------------------------------------------ the pages the added questions are printed on */
export const PAGE_W = 595.28, PAGE_H = 841.89, STRIP_H = 132;
const LEFT = 82, RIGHT = 556, LABEL_W = 178, TOP = 176, BOTTOM = 792, SIZE = 9, LINE = 11.5;
export interface AddedRow { kind: "heading" | "question"; text: string[]; y: number; h: number; key?: string }
export interface AddedPages { pages: AddedRow[][]; fields: PlacedField[]; left: number; right: number; labelWidth: number; size: number; line: number }
/** Words in lines no wider than `width` (Helvetica-like average widths; the drawing never runs out of its cell because they are generous). */
export function wrapLabel(text: string, width: number, size = SIZE): string[] {
  const per = Math.max(8, Math.floor(width / (size * 0.52))), lines: string[] = []; let line = "";
  for (const word of text.split(/\s+/).filter(Boolean).flatMap((w) => w.match(new RegExp(`.{1,${per}}`, "g")) ?? [])) { const next = line ? `${line} ${word}` : word; if (next.length <= per) line = next; else { lines.push(line); line = word; } }
  if (line) lines.push(line);
  return lines.length ? lines : [""];
}
/** The added questions in rows (label cell, answer cell) under their step's name, on as many pages as they need, and their fields. */
export function layoutAdded(doc: OnboardingDoc, form: FormDelta | null, firstPage: number, signer: OnboardingRole): AddedPages {
  const out: AddedPages = { pages: [], fields: [], left: LEFT, right: RIGHT, labelWidth: LABEL_W, size: SIZE, line: LINE };
  if (!form?.added.length) return out;
  let rows: AddedRow[] = [], y = TOP;
  const room = (h: number) => { if (!rows.length && !out.pages.length) { out.pages.push(rows); return; } if (y + h > BOTTOM) { rows = []; out.pages.push(rows); y = TOP; } };
  const steps = AGENT_STEPS[doc];
  const known = new Set(steps.map((s) => s.id));
  for (const step of [...steps.map((s) => s.id), ...new Set(form.added.map((f) => f.step).filter((s) => !known.has(s)))]) {
    const mine = form.added.filter((f) => f.step === step);
    if (!mine.length) continue;
    mine.forEach((f, i) => {
      const text = wrapLabel(f.label, LABEL_W - 12);
      // tall enough for the longest answer the question takes: a text answer (AGENT_TEXT_MAX) or a file name on up to three lines, a choice on its own lines
      const least = f.type === "long_text" ? 104 : f.type === "signature" ? 46 : f.type === "text" || f.type === "file" ? 38 : f.type === "choice" ? Math.max(...(f.choices ?? [""]).map((c) => wrapLabel(c, RIGHT - LEFT - LABEL_W - 12).length)) * LINE + 15 : 26;
      const h = Math.max(least, text.length * LINE + 12), head = i === 0 ? 22 : 0;
      room(h + head);
      if (head) { rows.push({ kind: "heading", text: [steps.find((s) => s.id === step)?.label ?? step], y, h: head }); y += head; }
      rows.push({ kind: "question", text, y, h, key: f.key });
      const x = LEFT + LABEL_W + 5, w = RIGHT - x - 5;
      const r4 = (n: number) => Math.round(n * 10000) / 10000;
      out.fields.push({ key: f.key, type: f.type === "signature" ? "signature" : "text", role: f.by === "staff" ? "sender" : signer, page: firstPage + out.pages.length - 1,
        x: r4(x / PAGE_W), y: r4((y + 3) / PAGE_H), w: r4(w / PAGE_W), h: r4((h - 6) / PAGE_H), required: f.type !== "signature" && f.by !== "staff" && f.required && !f.showIf, label: f.label.slice(0, 120), value: "" });
      y += h;
    });
    y += 12;
  }
  return out;
}
/** The added fields with their answers: what SLIT prints (a date as dd/mm/yyyy) and what the signer fills in (stored as answered). */
export function resolveAdded(fields: readonly PlacedField[], form: FormDelta | null, values: Record<string, string>, staffSignature = ""): { printed: PlacedField[]; recipient: PlacedField[] } {
  const printed: PlacedField[] = [], recipient: PlacedField[] = [];
  for (const f of fields) {
    const q = form?.added.find((a) => a.key === f.key), value = String(values[f.key] ?? "").trim();
    if (f.role !== "sender") { recipient.push({ ...f, value: f.type === "signature" ? "" : value.slice(0, AGENT_ANSWER_MAX) }); continue; }
    const shown = q?.type === "signature" ? staffSignature : answerText(q, value);
    if (shown) printed.push({ ...f, value: shown });
  }
  return { printed, recipient };
}
/** An answer as it is printed: an added date reads dd/mm/yyyy, everything else as it is. */
export const printAdded = <T>(key: string | null | undefined, value: T): T | string => key?.startsWith("x_") && typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : value;

/* ------------------------------------------------------------------ the printed words of a question on the document's own pages */
export interface PageWord { text: string; x: number; y: number; w: number; h: number }
/**
 * Where the words of a question are: the words beside its box (same row, to its left) or just above it, in points from the top left.
 * `boxes` are every box of the page, so the words of the question next to it are never taken. Null when nothing near it reads like it.
 */
export function findPrinted(words: readonly PageWord[], box: PageWord, boxes: readonly PageWord[], alike: (printed: string) => number): PageWord | null {
  const mid = (w: PageWord) => w.y + w.h / 2;
  const between = (w: PageWord, edge: number) => boxes.some((b) => b !== box && b.y < box.y + box.h && b.y + b.h > box.y && b.x > w.x && b.x < edge);
  const join = (list: PageWord[]) => { if (!list.length) return null; const x = Math.min(...list.map((w) => w.x)), y = Math.min(...list.map((w) => w.y));
    return { text: [...list].sort((a, b) => Math.abs(a.y - b.y) > 4 ? a.y - b.y : a.x - b.x).map((w) => w.text).join(" "), x, y, w: Math.max(...list.map((w) => w.x + w.w)) - x, h: Math.max(...list.map((w) => w.y + w.h)) - y }; };
  const left = join(words.filter((w) => w.x + w.w <= box.x + 4 && mid(w) > box.y - 3 && mid(w) < box.y + box.h + 3 && !between(w, box.x) && box.x - w.x < 330 && !boxes.some((b) => b !== box && w.x >= b.x - 2 && w.x + w.w <= b.x + b.w + 2 && mid(w) >= b.y && mid(w) <= b.y + b.h)));
  const above = join(words.filter((w) => w.x >= box.x - 6 && w.x + w.w <= box.x + box.w + 6 && mid(w) > box.y - 20 && mid(w) < box.y + Math.min(box.h / 2, 14)));
  const best = [left, above].filter((c): c is PageWord => !!c).map((c) => ({ c, s: alike(c.text) })).sort((a, b) => b.s - a.s)[0];
  return best && best.s >= 0.34 ? best.c : null;
}
