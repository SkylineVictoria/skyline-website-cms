// DOCUMENT-STUDIO stages 2 and 3: the pure part of templates (no network): variables, checks, assembly, values, and the Application
// form in a template's own variables. Used by the editor, generation, the workflow connection and the offline tests.
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template assembly, variables and checks; no configurable value.
import { sanitizeRichHtml } from "./rich-html.ts";
import type { FormDelta } from "./document-form.ts";
import type { LetterGroup, LetterVariable } from "./letter-variables.ts";
import type { Ref, StudioContent, StudioItem, StudioKind, StudioVersion } from "./studio-types.ts";
import { perRto, rtoZone } from "./per-rto.ts";

// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
const numberOf = (v: Pick<StudioVersion, "major" | "minor" | "patch" | "revision">) => `${v.major}.${v.minor}.${v.patch}.${v.revision}`;
export type VarType = "text" | "rich_text" | "number" | "currency" | "date" | "datetime" | "boolean" | "image" | "signature" | "list" | "table" | "repeating" | "calculated";
export type SourceKind = "record" | "manual" | "fixed" | "calc" | "system" | "form";
export type Expr = { op: string; args: Array<Expr | { var: string } | { value: string | number }> };
export interface Variable {
  id: string; key: string; label: string; description?: string; type: VarType;
  source: { kind: SourceKind; field?: string; value?: string; expr?: Expr };
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  required?: boolean; default?: string; format?: string; missing?: "block" | "blank" | "default";
}
export interface Condition { var?: string; op?: string; value?: string; all?: Condition[]; any?: Condition[] }
export type Block =
  | { type: "part"; part: Ref; imports?: Record<string, string>; when?: Condition; label?: string }
  | { type: "text"; html: string; when?: Condition; label?: string }
  | { type: "page_break"; when?: Condition }
  | { type: "repeat"; over: string; html: string; when?: Condition; label?: string };
export interface TemplateContent extends StudioContent {
  /** STUDIO-FORMS: the online form's questions as changes to Skyline's own form (the same FormDelta as hr.sign_templates.form). Absent: the questions
   *  are not managed here; present and empty: Skyline's own questions as they are. */
  form?: FormDelta; /** Which form the questions belong to: a workflow of WORKFLOWS. */ form_kind?: string;
  letterhead?: Ref;
  overrides?: { logo?: Ref | { removed: true }; header?: Ref | { removed: true }; footer?: Ref | { removed: true }; header_later?: Ref | { removed: true } };
  blocks?: Block[];
  variables?: Variable[];
  email?: { subject: string; html: string };
  title?: string;
}
export interface DataSource { key: string; grp: string; label: string; type: VarType; description: string; sample: string; workflow: string | null }

export const VAR_TYPES: Array<{ id: VarType; label: string }> = [
  { id: "text", label: "Text" }, { id: "rich_text", label: "Formatted text" }, { id: "number", label: "Number" }, { id: "currency", label: "Money" },
  { id: "date", label: "Date" }, { id: "boolean", label: "Yes / No" }, { id: "list", label: "List" }, { id: "table", label: "Table (rows)" }, { id: "image", label: "Picture" },
];
export const SOURCE_LABEL: Record<SourceKind, string> = {
  record: "From the record", manual: "Typed in when the document is made", fixed: "Fixed value", calc: "Calculated", system: "System value", form: "From a form",
};
export const SYSTEM_FIELDS = [
  { id: "today", label: "Today's date" }, { id: "now", label: "Date and time now" }, { id: "document_number", label: "Document number" },
  { id: "template_version", label: "Template version" }, { id: "page", label: "Page number" }, { id: "pages", label: "Total pages" },
];
export const CALC_OPS = [
  { id: "add", label: "Add" }, { id: "sub", label: "Subtract" }, { id: "mul", label: "Multiply" }, { id: "div", label: "Divide" },
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  { id: "concat", label: "Join text" }, { id: "date_add_days", label: "Date plus days" }, { id: "round", label: "Round" },
];
export const COND_OPS = [
  { id: "set", label: "has a value" }, { id: "empty", label: "is empty" }, { id: "true", label: "is Yes" }, { id: "false", label: "is No" },
  { id: "eq", label: "equals" }, { id: "ne", label: "does not equal" }, { id: "gt", label: "is more than" }, { id: "lt", label: "is less than" }, { id: "contains", label: "contains" },
];
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export const WORKFLOWS = [
  { id: "application_form", label: "Application for Enrolment", detail: "The application form students sign; it is printed, emailed and kept with each application." },
  // STUDIO-WORKFLOWS: the workflows that already make student documents; connecting writes the approved version into the workflow's own default template
  { id: "student_offer_letter", label: "Letter of Offer", detail: "The Letter of Offer issued from an application, then signed and accepted by the student." },
  // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  { id: "enrolment_letter", label: "Enrolment letter", detail: "The confirmation of enrolment letter a student requests." },
  { id: "completion_letter", label: "Completion letter", detail: "The letter given when a student completes their course." },
  // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  { id: "attendance_letter", label: "Attendance letter", detail: "The attendance letter a student requests." },
  // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  { id: "holiday_letter", label: "Holiday letter", detail: "The letter confirming a student's holiday break." },
  // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  { id: "leave_letter", label: "Leave letter", detail: "The letter confirming approved leave." },
  { id: "bank_address_letter", label: "Bank or address letter", detail: "The letter a student needs for a bank or as proof of address." },
  { id: "transcript_letter", label: "Transcript letter", detail: "The letter listing a student's units and results." },
  { id: "scholarship_letter", label: "Scholarship letter", detail: "The scholarship letter sent for the student's signature." },
  { id: "other_letter", label: "Other student letter", detail: "Any other letter a student requests." },
  // STUDIO-FINISH: staff and agency documents
  { id: "offer_letter", label: "Staff offer letter", detail: "The offer of employment made for a candidate or staff member, then sent for their signature." },
  { id: "agency_agreement", label: "Agency agreement letter", detail: "The letter sent to an education agency about its agreement." },
  // STUDIO-FORMS-REST: forms whose pages stay (an uploaded PDF, or an online form without one); Studio holds their questions
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  { id: "agent_application_form", label: "Agent application form", detail: "The form an education agent fills in to apply to work with SLIT." },
  { id: "agent_agreement", label: "Agent agreement", detail: "The Education Agent Agreement an approved agent signs." },
  { id: "agent_referee_check_form", label: "Agent referee check form", detail: "The form an agent's referees fill in." },
  { id: "staff_registration_form", label: "Staff registration form", detail: "The online form a new staff member fills in before they start." },
] as const;
/** STUDIO-FORMS-REST: a form that keeps its own pages; its Studio version is its questions only. */
// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
/** UNIVERSAL-FORMS: a form made in Studio that belongs to no workflow: people fill it in from their workspace. */
// rule-policy: technical universal-forms 2026-12-28 owner (UNIVERSAL-FORMS): a form made in Document Studio for people to fill in (fixed rules UNIVERSAL-FORMS); no configurable value.
export const FILL_IN_FORM = "custom_form";
export const isFillInForm = (kind?: string) => kind === FILL_IN_FORM;
export const isQuestionForm = (kind?: string) => ["agent_application_form", "agent_agreement", "agent_referee_check_form", "staff_registration_form", FILL_IN_FORM].includes(kind ?? "");

export const TOKEN = /\{\{\s*([^{}|]{1,80}?)\s*(\|[^{}]{0,40})?\}\}/g;
// rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): the letter workflows' repeating and conditional markers pass through Studio as written (fixed rules STUDIO-HELPERS); no configurable value.
/** STUDIO-HELPERS: the Letter of Offer's own repeating / conditional markers. Studio keeps them as written and never treats them as variables. */
export const isHelper = (raw: string) => /^(#each (courses|other_fees)|#if (multiple_courses|gst|discount)|\/each|\/if)$/i.test(raw.trim());
export const hasHelpers = (html: string | undefined | null) => /\{\{\s*(#each|#if|\/each|\/if)\b/i.test(String(html ?? ""));
export const tokensOf = (html: string | undefined | null) => [...new Set([...String(html ?? "").matchAll(TOKEN)].map((m) => m[1].trim().toLowerCase()).filter((k) => !isHelper(k)))];
export const newId = () => `v_${Math.random().toString(36).slice(2, 10)}`;
export const keyFrom = (label: string) => label.toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_+|_+$/g, "").replace(/^(\d)/, "v_$1").slice(0, 60) || "value";
export const isRef = (x: unknown): x is Ref => Boolean(x && typeof x === "object" && "item" in (x as object) && "version" in (x as object));
export const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

export const blankTemplate = (kind: StudioKind): TemplateContent => (kind === "email_template"
  ? { variables: [], blocks: [], email: { subject: "", html: "" } }
  : { variables: [], blocks: [] });

/** The local variables as entries of the editor's variable picker (inserted as {{key}} chips). */
export function pickerVariables(vars: Variable[], cat: DataSource[]): LetterVariable[] {
  const groupOf = (v: Variable): LetterGroup => {
    if (v.source.kind === "system") return "Page";
    const g = cat.find((c) => c.key === v.source.field)?.grp ?? "";
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    return (({ Student: "Student", Course: "Course", Enrolment: "Course", Fees: "Fees", Agent: "Agent / Agency", Organisation: "Institute", "Application form": "Application", Staff: "Student letter" } as Record<string, LetterGroup>)[g] ?? "Application");
  };
  return vars.map((v) => ({ key: v.key, group: groupOf(v), label: v.label, description: v.description ?? SOURCE_LABEL[v.source.kind], sourceKind: "entered", source: v.source.field ?? v.source.kind,
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    format: v.type === "date" ? "date" : v.type === "currency" ? "money" : "text", inputType: "text", required: !!v.required, editableSource: false, aliases: [], sample: sampleOf(v, cat) }));
}

export function sampleOf(v: Variable, cat: DataSource[]): string {
  if (v.source.kind === "fixed") return String(v.source.value ?? "");
  if (v.source.kind === "record") return cat.find((c) => c.key === v.source.field)?.sample ?? `[${v.label}]`;
  if (v.source.kind === "system") return v.source.field === "today" ? new Date().toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric" }) : v.source.field === "page" ? "1" : v.source.field === "pages" ? "2" : v.source.field === "template_version" ? "1.0.0.0" : "DOC-000001";
  if (v.default) return v.default;
  return v.type === "boolean" ? "true" : `[${v.label}]`;
}

export const versionOf = (versions: StudioVersion[], r?: Ref) => (r ? versions.find((x) => x.id === r.version) : undefined);

// ------------------------------------------------------------------------------------------------ STUDIO-ONE-ENGINE: linked content
// A component may include others (content.parts with an including role). They are printed after its own text, in the order listed, at
// exactly the versions linked, to any depth. Only wording is included: never a letterhead, header or footer, and never what the
// component only "relies on". The editor's preview, the PDF, the workflows and the checks all read it here.
export interface Part extends Ref { role?: string }
const INCLUDED = /^(includes?|part)$/;
export const partsOf = (c: StudioContent | undefined): Part[] => { const p = (c as { parts?: unknown } | undefined)?.parts; return Array.isArray(p) ? (p as Part[]).filter((x) => isRef(x)) : []; };
export const includesOf = (c: StudioContent | undefined): Part[] => partsOf(c).filter((p) => INCLUDED.test(p.role ?? "part"));
export const letterheadOf = (c: StudioContent | undefined): Part | undefined => partsOf(c).find((p) => p.role === "letterhead");
/** The number a policy prints for itself: its own version record, whether the text holds the detail or a number typed before (text from
 *  before the detail existed is only read, never rewritten). A typed number counts only where a policy states its own version. */
const OWN_VERSION = /\{\{\s*(?:document\.version|document_version|policy_version|version_number)\s*(?:\|[^{}]*)?\}\}/gi;
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
const STATED_VERSION = /((?:^|[>|(\u2022\u00b7\u2013\u2014]|\b(?:policy|document)(?=\s))(?:\s|&nbsp;)*(?:version|ver\.?)(?:\s|&nbsp;|:|<[^>]*>)*)(\d{1,3}(?:\.\d{1,3}){1,3})(?![\d.]*\d)/gi;
export const statesVersion = (html: string) => new RegExp(OWN_VERSION.source, "i").test(html) || new RegExp(STATED_VERSION.source, "i").test(html);
export function policyHtml(v: StudioVersion): string {
  const n = numberOf(v);
  return String(v.content.html ?? "").replace(OWN_VERSION, n).replace(STATED_VERSION, (_w, before: string) => `${before}${n}`);
}
/** A new policy text (from the AI, a file or typed): the version it states becomes the detail the system fills in, never a typed number. */
export const dynamicVersion = (html: string) => html.replace(OWN_VERSION, "{{document.version}}").replace(STATED_VERSION, "$1{{document.version}}");
export class CompositionError extends Error {}
/** A linked component's text with everything it includes. Refuses (never leaves out) a part that is missing or uses itself. */
export function composedHtml(versions: StudioVersion[], ref: Ref | undefined, trail: string[] = [], printed: Set<string> = new Set()): string {
  const v = versionOf(versions, ref);
  if (!v) throw new CompositionError("A linked component was not found, so the document was not made. Open the document and pick it again.");
  if (trail.includes(v.item_id)) throw new CompositionError("These components include each other in a circle, so the document was not made.");
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  let html = v.kind === "policy" ? policyHtml(v) : String(v.content.html ?? "");
  const list = includesOf(v.content);
  // what is listed here prints here, as often as it is listed; reached again through another part, it is not printed a second time
  if (!trail.length) list.forEach((p) => printed.add(p.item));
  for (const p of list) {
    if (p.item === v.item_id || trail.includes(p.item)) throw new CompositionError("These components include each other in a circle, so the document was not made.");
    if (trail.length) { if (printed.has(p.item)) continue; printed.add(p.item); }
    html += composedHtml(versions, p, [...trail, v.item_id], printed);
  }
  return html;
}
/** The {{details}} a linked component prints, its included parts too; [] when a part is missing (the problem list says so). */
export function composedTokens(versions: StudioVersion[], ref: Ref | undefined): string[] {
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  try { return tokensOf(composedHtml(versions, ref)).filter((k) => versionOf(versions, ref)?.kind !== "policy" || !PAGE_TOKENS.has(k)); } catch { return []; }
}
const PAGE_TOKENS = new Set(["page.number", "page.total", "page_number"]);
/** Every {{detail}} the linked parts of a template print: which part prints it, and which variable fills it (two = a conflict). */
export function linkedDetails(c: TemplateContent, versions: StudioVersion[], items: Array<{ id: string; name: string }>): Array<{ key: string; from: string[]; variables: Variable[] }> {
  const out = new Map<string, { key: string; from: string[]; variables: Variable[] }>();
  for (const b of c.blocks ?? []) if (b.type === "part") for (const key of composedTokens(versions, b.part)) {
    const row = out.get(key) ?? { key, from: [], variables: [] };
    const name = items.find((i) => i.id === b.part.item)?.name ?? "A component";
    if (!row.from.includes(name)) row.from.push(name);
    const v = (c.variables ?? []).find((x) => (b.imports?.[key] ? x.id === b.imports[key] : x.key === key));
    if (v && !row.variables.includes(v)) row.variables.push(v);
    out.set(key, row);
  }
  return [...out.values()];
}

// ------------------------------------------------------------------------------------------------ checks (same as the server's)
export interface Problem { level: "error" | "warning"; text: string }
export function templateProblems(kind: StudioKind, c: TemplateContent, items: StudioItem[], versions: StudioVersion[], cat: DataSource[]): Problem[] {
  const out: Problem[] = [];
  const vars = c.variables ?? [];
  const keys = new Set(vars.map((v) => v.key)), ids = new Set(vars.map((v) => v.id));
  const seen = new Set<string>();
  for (const v of vars) {
    if (!/^[a-z][a-z0-9_]{0,59}$/.test(v.key)) out.push({ level: "error", text: `Variable key "${v.key}" must start with a letter and use only small letters, digits and _.` });
    if (seen.has(v.key)) out.push({ level: "error", text: `Two variables have the key "${v.key}".` });
    seen.add(v.key);
    if (!v.label.trim()) out.push({ level: "error", text: `Variable "${v.key}" needs a label.` });
    if (v.source.kind === "record" && !cat.some((d) => d.key === v.source.field)) out.push({ level: "error", text: `Variable "${v.key}": pick the field it comes from.` });
    if (v.source.kind === "fixed" && (v.source.value ?? "") === "") out.push({ level: "error", text: `Variable "${v.key}" needs its fixed value.` });
    if (v.source.kind === "system" && !SYSTEM_FIELDS.some((f) => f.id === v.source.field)) out.push({ level: "error", text: `Variable "${v.key}": pick the system value.` });
    if (v.source.kind === "calc" && !v.source.expr) out.push({ level: "error", text: `Variable "${v.key}": set up the calculation.` });
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    if (v.missing === "default" && !v.default) out.push({ level: "error", text: `Variable "${v.key}" uses its default when missing: give the default.` });
  }
  const used = new Set<string>();
  const blocks = c.blocks ?? [];
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  if (kind !== "email_template" && !blocks.length && !isQuestionForm(c.form_kind)) out.push({ level: "error", text: "Add at least one block (a component or text)." });
  blocks.forEach((b, i) => {
    const where = `Block ${i + 1}`;
    if (b.when && !conditionVars(b.when).every((id) => ids.has(id))) out.push({ level: "error", text: `${where}: its condition uses a variable that is not in this template.` });
    if (b.when) conditionVars(b.when).forEach((id) => used.add(vars.find((v) => v.id === id)?.key ?? ""));
    if (b.type === "text" || b.type === "repeat") {
      for (const k of tokensOf(b.html)) { used.add(k); if (!keys.has(k) && !(b.type === "repeat" && k.startsWith("item."))) out.push({ level: "error", text: `${where} prints {{${k}}} but the template has no variable "${k}".` }); }
      if (b.type === "repeat" && !ids.has(b.over)) out.push({ level: "error", text: `${where}: pick the list or table it repeats over.` });
    }
    if (b.type === "part") {
      const pv = versionOf(versions, b.part);
      if (!pv) { out.push({ level: "error", text: `${where}: the linked component was not found.` }); return; }
      if (pv.state !== "published") out.push({ level: "error", text: `${where}: only a published version can be linked.` });
      try { composedHtml(versions, b.part); } catch (e) { out.push({ level: "error", text: `${where}: ${e instanceof Error ? e.message : "a part it includes was not found."}` }); }
      for (const k of composedTokens(versions, b.part)) {
        const mapped = b.imports?.[k];
        if (mapped) { if (!ids.has(mapped)) out.push({ level: "error", text: `${where}: {{${k}}} is mapped to a variable that is not in this template.` }); else used.add(vars.find((v) => v.id === mapped)?.key ?? ""); }
        else if (!keys.has(k)) out.push({ level: "error", text: `${where} (${items.find((x) => x.id === b.part.item)?.name ?? "component"}) prints {{${k}}}: add a variable "${k}" or map it.` });
        else used.add(k);
      }
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      const latest = versions.filter((x) => x.item_id === b.part.item && x.state === "published" && x.major < 1000 && (!x.effective_from || Date.parse(x.effective_from) <= Date.now())).sort((a, z) => z.major - a.major || z.minor - a.minor || z.patch - a.patch || z.revision - a.revision)[0];
      if (latest && !sameWording(latest, pv)) out.push({ level: "warning", text: `${where}: a newer version ${numberOf(latest)} of ${items.find((x) => x.id === b.part.item)?.name ?? "the component"} is published (this uses ${numberOf(pv)}).` });
    }
  });
  if (kind === "email_template") {
    if (!c.email?.subject?.trim()) out.push({ level: "error", text: "Give the email a subject." });
    for (const k of tokensOf(`${c.email?.subject ?? ""} ${c.email?.html ?? ""}`)) { used.add(k); if (!keys.has(k)) out.push({ level: "error", text: `The email prints {{${k}}} but the template has no variable "${k}".` }); }
  }
  for (const d of linkedDetails(c, versions, items)) if (d.variables.length > 1) out.push({ level: "warning", text: `{{${d.key}}} is filled from ${d.variables.map((v) => `"${v.label}"`).join(" and ")} in different parts: check that this is meant.` });
  for (const part of ["header", "footer", "header_later"] as const) for (const k of tokensOf(partHtml(c, versions, part))) used.add(k);
  for (const v of vars) {
    if (v.source.expr) exprVars(v.source.expr).forEach((id) => used.add(vars.find((x) => x.id === id)?.key ?? ""));
    if (!used.has(v.key)) out.push({ level: "warning", text: `Variable "${v.key}" is not used anywhere.` });
  }
  return out;
}
export const conditionVars = (c: Condition): string[] => [...(c.var ? [c.var] : []), ...(c.all ?? []).flatMap(conditionVars), ...(c.any ?? []).flatMap(conditionVars)];
export const exprVars = (e: Expr): string[] => e.args.flatMap((a) => ("var" in a ? [a.var] : "op" in a ? exprVars(a as Expr) : []));

/** Removing a variable that is still printed is refused (with where it is used). */
export function whereVariableUsed(c: TemplateContent, v: Variable, versions: StudioVersion[]): string[] {
  const out: string[] = [];
  (c.blocks ?? []).forEach((b, i) => {
    if ((b.type === "text" || b.type === "repeat") && tokensOf(b.html).includes(v.key)) out.push(`block ${i + 1}`);
    if (b.type === "part") { if (Object.values(b.imports ?? {}).includes(v.id) || (!b.imports?.[v.key] && composedTokens(versions, b.part).includes(v.key))) out.push(`block ${i + 1}`); }
    if (b.when && conditionVars(b.when).includes(v.id)) out.push(`the condition of block ${i + 1}`);
    if (b.type === "repeat" && b.over === v.id) out.push(`the repeat of block ${i + 1}`);
  });
  if (tokensOf(`${c.email?.subject ?? ""} ${c.email?.html ?? ""}`).includes(v.key)) out.push("the email");
  (c.variables ?? []).forEach((x) => { if (x.source.expr && exprVars(x.source.expr).includes(v.id)) out.push(`the calculation of "${x.key}"`); });
  return out;
}

/** Renaming a key rewrites its {{key}} in the template's own text (linked components keep theirs: their mapping is by id). */
export function renameVariable(c: TemplateContent, from: string, to: string): TemplateContent {
  const swap = (html: string) => html.replace(TOKEN, (whole, k: string, mod?: string) => (k.trim().toLowerCase() === from ? `{{${to}${mod ?? ""}}}` : whole));
  return {
    ...c,
    variables: (c.variables ?? []).map((v) => (v.key === from ? { ...v, key: to } : v)),
    blocks: (c.blocks ?? []).map((b) => {
      if (b.type === "text" || b.type === "repeat") return { ...b, html: swap(b.html) };
      if (b.type === "part" && !b.imports?.[from]) {
        // a component's {{from}} matched by key: keep it working by mapping it to the variable's id
        const v = (c.variables ?? []).find((x) => x.key === from);
        return v ? { ...b, imports: { ...(b.imports ?? {}), [from]: v.id } } : b;
      }
      return b;
    }),
    email: c.email ? { subject: swap(c.email.subject), html: swap(c.email.html) } : c.email,
  };
}

// ------------------------------------------------------------------------------------------------ assembly
/** The header / footer / later header of a template: its override, else its letterhead's. */
// rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): brand kits on headers and footers, translations, rule conditions, server generation and file import (fixed rules STUDIO-REMAINING); no configurable value.
/** STUDIO-REMAINING: a header or footer that uses a brand kit prints in the kit's text colour and font (serif or sans). */
export function kitStyled(v: StudioVersion | undefined, versions: StudioVersion[]): string {
  const html = v?.content.html ?? "";
  const kit = v ? versionOf(versions, (v.content as { brand_kit?: Ref }).brand_kit) : undefined;
  if (!kit || !html) return html;
  const colours = versionOf(versions, isRef(kit.content.colours) ? kit.content.colours : undefined)?.content.colours;
  const ink = Array.isArray(colours) ? colours.find((x) => /text|body|ink|dark/i.test(x.name))?.hex : undefined;
  const font = versionOf(versions, kit.content.font)?.content;
  const style = [ink && /^#[0-9a-f]{6}$/i.test(ink) ? `color:${ink}` : "", font?.family ? `font-family:${[font.family, font.fallback].filter(Boolean).join(", ").replace(/[^A-Za-z0-9 ,'-]/g, "")}` : ""].filter(Boolean).join(";");
  return style ? `<div style="${style}">${html}</div>` : html;
}
/** The version of the header / footer a template prints (its own override, else its letterhead's). */
export function partVersion(c: TemplateContent, versions: StudioVersion[], part: "header" | "footer" | "header_later"): StudioVersion | undefined {
  const o = c.overrides?.[part];
  if (o && "removed" in o) return undefined;
  if (isRef(o)) return versionOf(versions, o);
  if (part === "header_later") return undefined;
  const r = versionOf(versions, c.letterhead)?.content[part];
  return isRef(r) ? versionOf(versions, r) : undefined;
}
export function partHtml(c: TemplateContent, versions: StudioVersion[], part: "header" | "footer" | "header_later"): string {
  return kitStyled(partVersion(c, versions, part), versions);
}
export function logoRef(c: TemplateContent, versions: StudioVersion[]): Ref | null {
  const o = c.overrides?.logo;
  if (o && "removed" in o) return null;
  if (isRef(o)) return o;
  const lh = versionOf(versions, c.letterhead);
  if (isRef(lh?.content.logo)) return lh!.content.logo as Ref;
  // no logo on the letterhead: the logo of the brand kit the header uses
  const kit = versionOf(versions, (partVersion(c, versions, "header")?.content as { brand_kit?: Ref } | undefined)?.brand_kit);
  return isRef(kit?.content.logo) ? kit!.content.logo as Ref : null;
}
/** Two versions with the same wording: the same one, or a policy's versions that differ only in the letterhead digit. */
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export const sameWording = (a: StudioVersion, b: StudioVersion) => a.id === b.id || (a.item_id === b.item_id && a.kind === "policy" && a.major === b.major && a.minor === b.minor && a.patch === b.patch);

/** The header and footer as they print, pictures included: an uploaded header, footer or letterhead is a picture across the page; a
 *  header that holds the logo prints that one, else the letterhead's or the brand kit's. `picture` reads a stored picture as a data URL
 *  (null when it cannot be read). The browser's preview and the server's PDF both use this. */
export async function printedFrame(c: TemplateContent, versions: StudioVersion[], parts: ReturnType<typeof assemble>, picture: (file: { path: string; mime: string }) => Promise<string | null>) {
  const across = async (f: { path: string; mime: string } | undefined) => { const src = f ? await picture(f) : null; return src ? `<p><img src="${src}" style="width:100%;height:auto"></p>` : null; };
  const lh = versionOf(versions, c.letterhead)?.content;
  let header = await across(partVersion(c, versions, "header")?.content.file) ?? await across(lh?.file);
  if (!header) {
    const held = partsOf(partVersion(c, versions, "header")?.content).find((x) => x.role === "logo");
    const file = c.overrides?.logo && "removed" in c.overrides.logo ? undefined : versionOf(versions, isRef(c.overrides?.logo) ? c.overrides!.logo as Ref : held ?? logoRef(c, versions) ?? undefined)?.content.file;
    const src = file ? await picture(file) : null;
    header = src ? `<p><img src="${src}" height="48"></p>${parts.header}` : parts.header;
  }
  const footer = await across(partVersion(c, versions, "footer")?.content.file) ?? parts.footer;
  return { header: header || null, headerLater: await across(partVersion(c, versions, "header_later")?.content.file) ?? (parts.headerLater || null), footer: footer || null, body: parts.body || "<p></p>" };
}

// ------------------------------------------------------------------------------------------------ STUDIO-ONE-ENGINE: a policy by itself
const FROM_VERSION: Record<string, (v: StudioVersion) => string | null> = {
  effective_date: (v) => v.effective_from, approval_date: (v) => v.reviewed_at ?? v.effective_from, approved_on: (v) => v.reviewed_at ?? v.effective_from,
  last_review_date: (v) => v.reviewed_at ?? v.effective_from,
};
const melbourneDay = (iso: string) => new Date(iso).toLocaleDateString("en-CA", { timeZone: rtoZone() });
/** One exact policy version as a document: its title, version and start date, its wording with what it includes, and the letterhead linked
 *  in that version. Details come from the version record or the organisation; any other is asked for, and nothing is made while it is missing. */
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export function policyDocument(v: StudioVersion, name: string, versions: StudioVersion[], cat: Array<Pick<DataSource, "key" | "label" | "type">>): { content: TemplateContent; given: Record<string, string>; letterheadMissing: boolean } {
  const ref: Ref = { item: v.item_id, version: v.id };
  const html = composedHtml(versions, ref);
  const plain = html.replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/\s+/g, " ").trim().toLowerCase();
  const given: Record<string, string> = {};
  const words = (k: string) => k.replace(/[._]+/g, " ").replace(/^\w/, (ch) => ch.toUpperCase());
  const variables: Variable[] = composedTokens(versions, ref).filter((k) => k !== "page_total").map((k, i) => {
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    const key = keyFrom(k); const id = `v_pol${i}`; const base = { id, key, required: true, missing: "block" as const };
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    if (/^(policy|document)_?(title|name)$/.test(key)) { given[key] = name; return { ...base, label: "Title", type: "text", source: { kind: "manual" } }; }
    const own = FROM_VERSION[key]?.(v);
    if (own) { given[key] = melbourneDay(own); return { ...base, label: words(k), type: "date", source: { kind: "manual" } }; }
    const field = cat.find((d) => d.key === k || keyFrom(d.key) === key) ?? (/^(college|rto)_name$/.test(key) ? cat.find((d) => d.key === "organisation.name") : undefined);
    if (field) return { ...base, label: field.label, type: field.type, source: { kind: "record", field: field.key } };
    return { ...base, label: words(k), type: /date/.test(key) ? "date" : "text", source: { kind: "manual" } };
  });
  const says = [statesVersion(String(v.content.html ?? "")) ? "" : `Version ${numberOf(v)}`, /\{\{\s*effective_date/i.test(html) || !v.effective_from ? "" : `Effective ${formatDate(melbourneDay(v.effective_from))}`].filter(Boolean).join(" | ");
  const head = `${plain.slice(0, 400).includes(name.trim().toLowerCase()) ? "" : `<h1>${esc(name)}</h1>`}${says ? `<p>${says}</p>` : ""}`;
  const lh = letterheadOf(v.content);
  const at = lh ? versionOf(versions, lh) : undefined;
  return { given, letterheadMissing: !at, content: { title: name, ...(at ? { letterhead: { item: lh!.item, version: lh!.version } } : {}), variables,
    blocks: [...(head ? [{ type: "text" as const, html: head }] : []), { type: "part" as const, part: ref, imports: Object.fromEntries(variables.map((x) => [composedTokens(versions, ref).find((k) => keyFrom(k) === x.key) ?? x.key, x.id])) }] } };
}
/** The page number line of a letterhead, when neither its footer nor its header prints one. */
export function withPageNumbers(footer: string | null, header: string | null, letterhead: StudioContent | undefined): string | null {
  if (/\{\{\s*page\.number/i.test(`${header ?? ""}${footer ?? ""}`)) return footer;
  const format = letterhead?.page?.numbering?.format || "Page {page} of {pages}";
  return `${footer ?? ""}<p style="text-align:right">${esc(format).replace("{page}", "{{page.number}}").replace("{pages}", "{{page.total}}")}</p>`;
}

/** Every exact version a template version uses (recorded with each issued document). */
export function partsUsed(c: TemplateContent, versions: StudioVersion[], items: StudioItem[]): Array<{ role: string; item: string; version: string; name: string; number: string }> {
  const refs: Array<[string, Ref]> = [];
  if (c.letterhead) refs.push(["letterhead", c.letterhead]);
  const lh = versionOf(versions, c.letterhead);
  for (const k of ["logo", "header", "footer", "colours", "font", "layout"] as const) { const r = lh?.content[k as keyof StudioContent]; if (isRef(r)) refs.push([`letterhead ${k}`, r]); }
  for (const k of ["logo", "header", "footer", "header_later"] as const) { const r = c.overrides?.[k]; if (isRef(r)) refs.push([k.replace("_", " "), r]); }
  (c.blocks ?? []).forEach((b, i) => { if (b.type === "part") refs.push([`block ${i + 1}`, b.part]); });
  // everything those are made of, to any depth (the server records the same from its own links)
  const known = new Set(refs.map(([role, r]) => `${role}:${r.version}`));
  for (let i = 0; i < refs.length && refs.length < 500; i++) {
    const [role, r] = refs[i];
    if (role.split(" > ").length > 12) continue;
    const down = versionOf(versions, r)?.content as Record<string, unknown> | undefined;
    const kids: Array<[string, Ref]> = [...(/^letterhead$/.test(role) ? [] : ["logo", "header", "footer", "colours", "font", "layout", "brand_kit", "letterhead", "language"].flatMap((k) => (isRef(down?.[k]) ? [[k, down![k] as Ref] as [string, Ref]] : []))), ...partsOf(down as StudioContent | undefined).map((p) => [(p.role ?? "part").replace("_", " "), p] as [string, Ref])];
    for (const [k, kid] of kids) { const at = `${role} > ${k}`; if (!known.has(`${at}:${kid.version}`)) { known.add(`${at}:${kid.version}`); refs.push([at, kid]); } }
  }
  return refs.map(([role, r]) => { const v = versionOf(versions, r); return { role, item: r.item, version: r.version, name: items.find((x) => x.id === r.item)?.name ?? "", number: v ? numberOf(v) : "" }; });
}

export const evalCond = (c: Condition | undefined, vals: Record<string, string>, byId: Map<string, Variable>): boolean => {
  if (!c) return true;
  if (c.all) return c.all.every((x) => evalCond(x, vals, byId));
  if (c.any) return c.any.some((x) => evalCond(x, vals, byId));
  const v = c.var ? byId.get(c.var) : undefined;
  const raw = v ? (vals[v.key] ?? "") : "";
  const num = (s: string) => Number(String(s).replace(/[^0-9.-]/g, ""));
  switch (c.op) {
    case "set": return raw.trim() !== "";
    case "empty": return raw.trim() === "";
    case "true": return /^(true|yes|y|1)$/i.test(raw.trim());
    case "false": return !/^(true|yes|y|1)$/i.test(raw.trim());
    case "eq": return raw.trim().toLowerCase() === String(c.value ?? "").trim().toLowerCase();
    case "ne": return raw.trim().toLowerCase() !== String(c.value ?? "").trim().toLowerCase();
    case "gt": return num(raw) > num(String(c.value ?? ""));
    case "lt": return num(raw) < num(String(c.value ?? ""));
    case "contains": return raw.toLowerCase().includes(String(c.value ?? "").toLowerCase());
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    default: return true;
  }
};
const evalExpr = (e: Expr, vals: Record<string, string>, byId: Map<string, Variable>): string => {
  const arg = (a: Expr["args"][number]): string => ("var" in a ? vals[byId.get(a.var)?.key ?? ""] ?? "" : "value" in a ? String(a.value) : evalExpr(a as Expr, vals, byId));
  const nums = e.args.map((a) => Number(arg(a).replace(/[^0-9.-]/g, "")) || 0);
  switch (e.op) {
    case "add": return String(nums.reduce((s, x) => s + x, 0));
    case "sub": return String(nums.slice(1).reduce((s, x) => s - x, nums[0] ?? 0));
    case "mul": return String(nums.reduce((s, x) => s * x, 1));
    case "div": return nums[1] ? String((nums[0] ?? 0) / nums[1]) : "";
    case "round": return String(Math.round((nums[0] ?? 0) * 100) / 100);
    case "concat": return e.args.map(arg).filter(Boolean).join(" ");
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    case "date_add_days": { const d = new Date(arg(e.args[0])); if (Number.isNaN(d.getTime())) return ""; d.setDate(d.getDate() + (nums[1] ?? 0)); return d.toISOString().slice(0, 10); }
    default: return "";
  }
};
/** STUDIO-LANGUAGE: how dates and money print, from the document's language profile (Australian English when none is set). */
export interface DocumentFormat { language: string; date_format: string; currency: string }
// rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): Document Studio wizards, markers and formats (fixed rules STUDIO-HELPERS, STUDIO-LANGUAGE, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
export const DEFAULT_FORMAT: DocumentFormat = { language: "en-AU", date_format: "d MMMM yyyy", currency: "AUD" };
const documentFormatKept = perRto<DocumentFormat>(() => DEFAULT_FORMAT);
/** Runs the work with a language profile's formats, then puts the usual ones back. */
export async function withDocumentFormat<T>(f: Partial<DocumentFormat> | null | undefined, work: () => Promise<T> | T): Promise<T> {
  const before = documentFormatKept.value;
  // rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): Document Studio wizards, markers and formats (fixed rules STUDIO-HELPERS, STUDIO-LANGUAGE, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  documentFormatKept.value = { language: /^[a-z]{2}(-[A-Z]{2})?$/.test(f?.language ?? "") ? f!.language! : DEFAULT_FORMAT.language, date_format: f?.date_format || DEFAULT_FORMAT.date_format, currency: /^[A-Z]{3}$/.test(f?.currency ?? "") ? f!.currency! : DEFAULT_FORMAT.currency };
  try { return await work(); } finally { documentFormatKept.value = before; }
}
// rule-policy: technical studio-language 2026-12-26 owner (STUDIO-LANGUAGE): dates and money print as the document's language profile says (fixed rules STUDIO-LANGUAGE); no configurable value.
export const formatDate = (iso: string, f: DocumentFormat = documentFormatKept.value): string => {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  const two = (n: number) => String(n).padStart(2, "0");
  if (f.date_format === "yyyy-MM-dd") return iso.slice(0, 10);
  if (f.date_format === "dd/MM/yyyy") return `${two(d.getUTCDate())}/${two(d.getUTCMonth() + 1)}/${d.getUTCFullYear()}`;
  const month = d.toLocaleDateString(f.language, { month: "long", timeZone: "UTC" });
  return f.date_format === "MMMM d, yyyy" ? `${month} ${d.getUTCDate()}, ${d.getUTCFullYear()}` : `${d.getUTCDate()} ${month} ${d.getUTCFullYear()}`;
};
const formatValue = (v: Variable, raw: string): string => {
  if (raw === "") return raw;
  if (v.type === "date" && /^\d{4}-\d{2}-\d{2}/.test(raw)) return formatDate(raw);
  if (v.type === "currency" && !Number.isNaN(Number(raw))) return Number(raw).toLocaleString(documentFormatKept.value.language, { style: "currency", currency: documentFormatKept.value.currency });
  if (v.type === "boolean") return /^(true|yes|y|1)$/i.test(raw) ? "Yes" : "No";
  return raw;
};

/** Every variable's value: given values (record / typed in), fixed values, system values, calculations, defaults. */
export function resolveValues(c: TemplateContent, given: Record<string, string>, ctx: { versionNumber: string; documentNumber?: string }): { values: Record<string, string>; missing: string[] } {
  const vars = c.variables ?? [];
  const byId = new Map(vars.map((v) => [v.id, v]));
  const vals: Record<string, string> = {};
  for (const v of vars) {
    if (v.source.kind === "fixed") vals[v.key] = String(v.source.value ?? "");
    else if (v.source.kind === "system") vals[v.key] = v.source.field === "today" ? new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(new Date()) : v.source.field === "now" ? new Date().toLocaleString("en-AU", { timeZone: rtoZone() }) : v.source.field === "template_version" ? ctx.versionNumber : v.source.field === "document_number" ? (ctx.documentNumber ?? "") : "";
    else if (v.source.kind !== "calc") vals[v.key] = String(given[v.key] ?? (v.source.field ? given[v.source.field] ?? "" : ""));
  }
  for (let pass = 0; pass < 4; pass++) for (const v of vars) if (v.source.kind === "calc" && v.source.expr) vals[v.key] = evalExpr(v.source.expr, vals, byId);
  const missing: string[] = [];
  for (const v of vars) {
    if ((vals[v.key] ?? "") === "" && v.source.kind !== "system") {
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      if (v.missing === "default" && v.default) vals[v.key] = v.default;
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      else if ((v.missing ?? "block") === "block" && v.required !== false) missing.push(v.label);
    }
  }
  return { values: vals, missing };
}

const fill = (html: string, vals: Record<string, string>, vars: Variable[], row?: Record<string, string>) => html.replace(TOKEN, (whole, raw: string) => {
  if (isHelper(raw)) return "";  // the workflow repeats and hides these sections; a Studio preview shows each once
  const k = raw.trim().toLowerCase();
  if (row && k.startsWith("item.")) return esc(String(row[k.slice(5)] ?? ""));
  if (k === "page_number" || k === "page.number") return "{{page.number}}";
  const v = vars.find((x) => x.key === k);
  if (!v) return whole;
  if (v.source.kind === "system" && v.source.field === "page") return "{{page.number}}";
  if (v.source.kind === "system" && v.source.field === "pages") return "{{page.total}}";
  const value = formatValue(v, vals[k] ?? "");
  return v.type === "rich_text" ? sanitizeRichHtml(value) : esc(value).replace(/\n/g, "<br>");
});
const rowsOf = (raw: string): Array<Record<string, string>> => { try { const x = JSON.parse(raw); return Array.isArray(x) ? x.map((r) => (r && typeof r === "object" ? r : { value: String(r) })) : []; } catch { return raw.split(/\n|,/).map((s) => ({ value: s.trim() })).filter((r) => r.value); } };

/** The template as one document (component versions put in, conditions and repeats applied, values filled; page numbers left as tokens). */
export function assemble(c: TemplateContent, versions: StudioVersion[], vals: Record<string, string>): { header: string; headerLater: string; footer: string; body: string } {
  const vars = c.variables ?? [];
  const byId = new Map(vars.map((v) => [v.id, v]));
  const body: string[] = [];
  for (const b of c.blocks ?? []) {
    if (!evalCond(b.when, vals, byId)) continue;
    if (b.type === "page_break") body.push('<p style="page-break-before:always"></p>');
    else if (b.type === "text") body.push(fill(b.html, vals, vars));
    else if (b.type === "repeat") { const over = byId.get(b.over); for (const row of rowsOf(vals[over?.key ?? ""] ?? "")) body.push(fill(b.html, vals, vars, row)); }
    else if (b.type === "part") {
      const html = composedHtml(versions, b.part);
      // the component's {{key}} mapped to this template's variable (by id)
      const mapped = html.replace(TOKEN, (whole, raw: string, mod?: string) => { const id = b.imports?.[raw.trim().toLowerCase()]; const v = id ? byId.get(id) : undefined; return v ? `{{${v.key}${mod ?? ""}}}` : whole; });
      body.push(fill(mapped, vals, vars));
    }
  }
  return { header: fill(partHtml(c, versions, "header"), vals, vars), headerLater: fill(partHtml(c, versions, "header_later"), vals, vars), footer: fill(partHtml(c, versions, "footer"), vals, vars), body: body.join("") };
}


// ------------------------------------------------------------------------------------------------ the Application form workflow
// rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): the workflows a Studio document can be connected to and what they can print (fixed rules STUDIO-WORKFLOWS); no configurable value.
/** STUDIO-FORMS: a letter's own question stands in the wording as {{x_…}}; staff answer it before the letter is made. */
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
const isQuestion = (v: Variable, workflow: string) => workflow !== "application_form" && v.source.kind === "form" && /^x_[a-z_]+$/.test(v.key);
export function applicationFormParts(c: TemplateContent, versions: StudioVersion[], title: string, workflow: string = "application_form"): { title: string; header_html: string; header_later_html: string; body_html: string; footer_html: string } {
  const vars = c.variables ?? [];
  const problems: string[] = [];
  for (const v of vars) {
    if (v.source.kind === "manual" || v.source.kind === "calc" || (v.source.kind === "form" && !isQuestion(v, workflow))) problems.push(`"${v.label}" is ${SOURCE_LABEL[v.source.kind].toLowerCase()}: this workflow fills only details from the record, fixed values and page numbers.`);
  }
  if ((c.blocks ?? []).some((b) => b.when || b.type === "repeat")) problems.push("This workflow prints every block: remove the conditions and repeating sections first.");
  if (workflow === "application_form" && [partHtml(c, versions, "header"), partHtml(c, versions, "footer"), ...(c.blocks ?? []).map((b) => (b.type === "text" ? b.html : b.type === "part" ? composedHtml(versions, b.part) : ""))].some(hasHelpers))
    problems.push("The application form cannot print repeating or conditional markers ({{#each}} / {{#if}}): remove them first.");
  if (problems.length) throw new Error(problems.join(" "));
  const names: Record<string, string> = {};
  for (const v of vars) {
    // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
    if (isQuestion(v, workflow)) { names[v.key] = `{{${v.key}}}`; continue; }
    // a staff offer prints its fields by their one-word names
    if (v.source.kind === "record") names[v.key] = `{{${workflow === "offer_letter" ? String(v.source.field ?? "").replace(/^staffoffer\./, "") : v.source.field}}}`;
    else if (v.source.kind === "system") names[v.key] = v.source.field === "page" ? "{{page.number}}" : v.source.field === "pages" ? "{{page.total}}" : v.source.field === "template_version" ? "{{document.version}}" : v.source.field === "today" ? (workflow === "application_form" ? "{{application.submitted_on}}" : workflow === "student_offer_letter" ? "{{offer.date}}" : workflow === "offer_letter" ? "{{today}}" : "{{letter.date}}") : "";
    else if (v.source.kind === "fixed") names[v.key] = esc(String(v.source.value ?? ""));
  }
  // assemble with each value standing for its application form name (modifiers such as |h40 kept)
  const keep = (html: string) => html.replace(TOKEN, (whole, raw: string, mod?: string) => { const n = names[raw.trim().toLowerCase()]; return n === undefined ? whole : n.startsWith("{{") ? n.replace("}}", `${mod ?? ""}}}`) : n; });
  const byId = new Map(vars.map((v) => [v.id, v]));
  const body = (c.blocks ?? []).map((b) => {
    if (b.type === "page_break") return '<p style="page-break-before:always"></p>';
    if (b.type === "text") return keep(b.html);
    if (b.type === "part") {
      const html = composedHtml(versions, b.part);
      return keep(html.replace(TOKEN, (whole, raw: string, mod?: string) => { const id = b.imports?.[raw.trim().toLowerCase()]; const v = id ? byId.get(id) : undefined; return v ? `{{${v.key}${mod ?? ""}}}` : whole; }));
    }
    return "";
  }).join("");
  return { title, header_html: keep(partHtml(c, versions, "header")), header_later_html: keep(partHtml(c, versions, "header_later")), body_html: body, footer_html: keep(partHtml(c, versions, "footer")) };
}


/** The default Application form (its header, later header, footer and body) in a template's own variables: every application form name
 *  becomes a local variable mapped to that field (page numbers and the version to system values). Pure: the import and the tests use it. */
export function splitApplicationForm(tpl: { header_html?: unknown; header_later_html?: unknown; footer_html?: unknown; body_html?: unknown }, cat: DataSource[], makeId: () => string = newId) {
  const vars = new Map<string, Variable>();
  const local = (field: string) => {
    if (field === "page.number" || field === "page.total" || field === "document.version") {
      const key = field === "page.number" ? "page_number" : field === "page.total" ? "page_total" : "document_version";
      // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
      if (!vars.has(key)) vars.set(key, { id: makeId(), key, label: key === "page_number" ? "Page number" : key === "page_total" ? "Total pages" : "Document version", type: "text", source: { kind: "system", field: field === "page.number" ? "page" : field === "page.total" ? "pages" : "template_version" }, missing: "blank", required: false });
      return key;
    }
    // STUDIO-FORMS: a question of the letter itself, answered by staff
    // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
    if (/^x_[a-z_]+$/.test(field)) { if (!vars.has(field)) vars.set(field, { id: makeId(), key: field, label: field.slice(2).replace(/_/g, " ").replace(/^./, (c) => c.toUpperCase()), type: "text", source: { kind: "form" }, missing: "blank", required: false }); return field; }
    const key = keyFrom(field);
    // a one-word field (a staff offer's) is in the catalogue as staffoffer.<field>
    if (!field.includes(".")) field = `staffoffer.${field}`;
    const src = cat.find((c) => c.key === field);
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    if (!vars.has(key)) vars.set(key, { id: makeId(), key, label: src?.label ?? field, description: src?.description, type: (src?.type ?? "text") as VarType, source: { kind: "record", field }, missing: "blank", required: false });
    return key;
  };
  const rewrite = (html: unknown) => String(html ?? "").replace(TOKEN, (whole, raw: string, mod?: string) => (isHelper(raw) ? whole : `{{${local(raw.trim().toLowerCase())}${mod ?? ""}}}`));
  const parts = { header: rewrite(tpl.header_html), later: rewrite(tpl.header_later_html), footer: rewrite(tpl.footer_html), body: rewrite(tpl.body_html) };
  return { ...parts, variables: [...vars.values()] };
}
