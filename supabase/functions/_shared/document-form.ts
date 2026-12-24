// DYNAMIC-DOCUMENTS (owner 2026-12-24): the fields a document version adds to, removes from or changes on Skyline's own form
// (hr.sign_templates.form). Pure and shared: the wizard, the application page, the PDF, the email worker and the Documents screens all
// read a form through applyForm, so the form, the flow and the PDF are always the same version. No form (null) returns the very same
// sections, so a document without field changes behaves and prints exactly as before. No imports: the offline tests load this file too.

export const FIELD_TYPES = ["text", "long_text", "number", "date", "yes_no", "choice", "file", "signature"] as const;
export type FormFieldType = typeof FIELD_TYPES[number];
export const FIELD_TYPE_LABEL: Record<FormFieldType, string> = {
  text: "Text", long_text: "Long text", number: "Number", date: "Date", yes_no: "Yes / No", choice: "Choice", file: "File", signature: "Signature",
};
export type FilledBy = "student" | "agent" | "staff";
export interface FormCondition { field: string; equals: string[] }
export interface AddedField {
  key: string; label: string; type: FormFieldType; choices?: string[]; required: boolean; help?: string; step: string; by: FilledBy; showIf?: FormCondition;
  /** What it fills besides being stored and printed (a student contact detail); absent = only store and print. */
  link?: string;
}
export interface FieldChange { label?: string; help?: string; required?: boolean }
export interface FormDelta { removed: string[]; changed: Record<string, FieldChange>; added: AddedField[] }
export const EMPTY_FORM: FormDelta = { removed: [], changed: {}, added: [] };

/** A stored form as read from the database (anything malformed reads as no changes). */
export function readForm(raw: unknown): FormDelta | null {
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return null;
  const f = raw as Record<string, unknown>;
  const added = Array.isArray(f.added) ? (f.added as AddedField[]).filter((x) => x && typeof x.key === "string" && typeof x.label === "string" && FIELD_TYPES.includes(x.type)) : [];
  const removed = Array.isArray(f.removed) ? (f.removed as unknown[]).filter((x): x is string => typeof x === "string") : [];
  const changed = f.changed && typeof f.changed === "object" && !Array.isArray(f.changed) ? f.changed as Record<string, FieldChange> : {};
  return added.length || removed.length || Object.keys(changed).length ? { removed, changed, added } : null;
}
/** The form version an application (or another record) was started with: its data.form. */
export const pinnedForm = (data: unknown): FormDelta | null => readForm(((data as { form?: { fields?: unknown } } | null | undefined)?.form)?.fields);

/** The steps of the enrolment form a new field can join, each found by one of Skyline's own questions in it. */
export interface FormStep { id: string; label: string; anchor: string }
export const ENROLMENT_STEPS: readonly FormStep[] = [
  { id: "personal", label: "Personal details", anchor: "passport_number" },
  { id: "address", label: "Address", anchor: "address_type" },
  { id: "identifier", label: "About the student", anchor: "employment" },
  { id: "usi", label: "USI", anchor: "has_usi" },
  { id: "emergency", label: "Emergency contact", anchor: "ec_name" },
  { id: "course", label: "Course and intake", anchor: "preferred_intake" },
  { id: "study", label: "Study details", anchor: "study_reason" },
];
/** The step a document version gives when it names one Skyline does not have. */
export const DEFAULT_STEP = "study";

const INPUT_TYPE: Record<FormFieldType, string> = { text: "text", long_text: "textarea", number: "text", date: "date", yes_no: "radio", choice: "select", file: "file", signature: "signature" };
type AnyField = { name: string; label: string; type: string; required?: boolean; options?: string[]; description?: string; full?: boolean; showIf?: FormCondition };
type AnySection = { title?: string; fields: AnyField[] };

/** An added field as a question of the form. `added` tells the controls and rules that need its own type and who fills it. */
export function addedQuestion(f: AddedField): AnyField & { added: AddedField } {
  return {
    name: f.key, label: f.label, type: INPUT_TYPE[f.type], required: f.required,
    ...(f.type === "yes_no" ? { options: ["Yes", "No"] } : f.type === "choice" ? { options: f.choices ?? [] } : {}),
    ...(f.help ? { description: f.help } : {}), ...(f.showIf ? { showIf: f.showIf } : {}), ...(f.type === "long_text" ? { full: true } : {}), added: f,
  };
}

/** Skyline's sections with this version's changes: removed questions out, changed labels / help / required in, added ones at the end of their step. */
export function applyForm<S>(sections: readonly S[], form: FormDelta | null | undefined, steps: readonly FormStep[] = ENROLMENT_STEPS): S[] {
  if (!form) return sections as S[];
  const removed = new Set(form.removed);
  const placed = new Set<string>();
  const out = (sections as readonly unknown[] as readonly AnySection[]).map((section) => {
    const own = section.fields.filter((f) => !removed.has(f.name)).map((f) => {
      const c = form.changed[f.name];
      return c ? { ...f, ...(c.label ? { label: c.label } : {}), ...(c.help !== undefined ? { description: c.help || undefined } : {}), ...(c.required !== undefined ? { required: c.required } : {}) } : f;
    });
    const mine = form.added.filter((f) => !placed.has(f.key) && section.fields.some((x) => x.name === (steps.find((s) => s.id === f.step) ?? steps.find((s) => s.id === DEFAULT_STEP) ?? steps[0])?.anchor));
    mine.forEach((f) => placed.add(f.key));
    return { ...section, fields: [...own, ...mine.map(addedQuestion)] };
  });
  // a step Skyline's form does not have (a document with its own headings) becomes a section of its own
  const rest = form.added.filter((f) => !placed.has(f.key));
  for (const title of [...new Set(rest.map((f) => f.step))]) out.push({ title: steps.find((s) => s.id === title)?.label ?? title, fields: rest.filter((f) => f.step === title).map(addedQuestion) });
  return out as unknown as S[];
}

const text = (v: unknown) => (v === null || v === undefined ? "" : Array.isArray(v) ? v.join(", ") : String(v)).trim();
export function conditionHolds(c: FormCondition | undefined, values: Record<string, unknown>): boolean {
  if (!c) return true;
  const given = (Array.isArray(values[c.field]) ? values[c.field] as unknown[] : [values[c.field]]).map((x) => text(x).toLowerCase());
  return c.equals.some((e) => given.includes(e.trim().toLowerCase()));
}
/** Why an answer to an added field is not accepted ("" = fine). The database checks the same (skyline_private.form_answer_problem). */
export function answerProblem(f: AddedField, value: unknown, required = f.required): string {
  const v = text(value);
  if (!v) return required ? "Answer this question." : "";
  switch (f.type) {
    case "text": return v.length > 500 ? "Keep it to 500 characters." : "";
    case "long_text": return v.length > 4000 ? "Keep it to 4000 characters." : "";
    case "number": return /^-?\d{1,15}(\.\d{1,6})?$/.test(v) ? "" : "Enter a number.";
    case "date": return /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(Date.parse(v)) ? "" : "Enter a date.";
    case "yes_no": return v === "Yes" || v === "No" ? "" : "Choose Yes or No.";
    case "choice": return (f.choices ?? []).includes(v) ? "" : "Choose one of the answers.";
    default: return "";
  }
}
/** An answer as text on a screen (a drawn signature is a picture, a file its name). */
export const answerText = (f: AddedField | undefined, value: unknown): string => {
  const v = text(value);
  if (/^data:image\//.test(v)) return "Signed";
  return f?.type === "date" && /^\d{4}-\d{2}-\d{2}$/.test(v) ? v.split("-").reverse().join("/") : v;
};

/** A new field's own name: x_ and its words, letters only (the database refuses anything else). */
export function fieldKey(label: string, taken: Iterable<string>): string {
  const used = new Set(taken);
  const words = label.toLowerCase().normalize("NFKD").replace(/[^a-z]+/g, "_").replace(/_+/g, "_").replace(/^_|_$/g, "").slice(0, 40).replace(/_$/, "") || "field";
  if (!used.has(`x_${words}`)) return `x_${words}`;
  for (let i = 0; ; i += 1) { const k = `x_${words}_${i < 26 ? String.fromCharCode(97 + i) : `${String.fromCharCode(97 + Math.floor(i / 26) - 1)}${String.fromCharCode(97 + (i % 26))}`}`; if (!used.has(k)) return k; }
}

/* ------------------------------------------------------------------ comparing a document with the version in use */
/** One question of the version in use. */
export interface CurrentField { name: string; label: string; type: FormFieldType; choices?: string[]; required: boolean; help?: string; step?: string }
/** One question read from the new document (by the AI; `matches` is the current question it found it to be). */
export interface ReadField {
  label: string; type: FormFieldType; choices?: string[]; required?: boolean; help?: string; step?: string; by?: FilledBy; showIf?: { label: string; equals: string[] };
  matches?: string | null; sure?: boolean;
}
export type RowKind = "same" | "new" | "removed" | "renamed" | "type" | "required" | "wording" | "unsure";
export interface CompareRow { id: string; kinds: RowKind[]; current?: CurrentField; read?: ReadField }

export function toFieldType(type: string, options?: readonly string[]): FormFieldType {
  if ((FIELD_TYPES as readonly string[]).includes(type)) return type as FormFieldType;
  if (type === "textarea") return "long_text";
  if (type === "radio" || type === "select" || type === "checkbox") return options && options.length === 2 && options.every((o) => /^(yes|no)$/i.test(o)) ? "yes_no" : "choice";
  return "text";
}
const STOP = new Set(["the", "a", "an", "of", "your", "you", "please", "if", "any", "applicable", "is", "are", "in", "for", "to", "and", "or", "details", "student", "students", "enter"]);
const SAME_WORD: Record<string, string> = {
  phone: "mobile", telephone: "mobile", cell: "mobile", cellphone: "mobile", contact: "mobile", number: "no", num: "no", surname: "lastname", family: "lastname", last: "lastname", given: "firstname", first: "firstname",
  forename: "firstname", sex: "gender", birthdate: "birth", dob: "birth", born: "birth", mail: "email", postcode: "zip", postal: "zip", suburb: "city", town: "city",
};
const plain = (label: string) => label.toLowerCase().normalize("NFKD").replace(/\([^)]*\)/g, " ").replace(/e-mail/g, "email").replace(/[^a-z0-9]+/g, " ").trim();
const words = (label: string) => [...new Set(plain(label).split(" ").filter((w) => w && !STOP.has(w)).map((w) => SAME_WORD[w] ?? w))];
/** How alike two labels are by meaning, 0 to 1 (Mobile = Phone number, Surname = Family name, DOB = Date of birth). */
export function likeness(a: string, b: string): number {
  if (plain(a) === plain(b)) return 1;
  const drop = (list: string[]) => { const k = list.filter((w) => !["no", "name", "date", "address"].includes(w)); return k.length ? k : list; };
  const x = drop(words(a)), y = drop(words(b));
  if (!x.length || !y.length) return 0;
  const shared = x.filter((w) => y.includes(w)).length;
  return shared / Math.max(x.length, y.length);
}
const sameWording = (a?: string, b?: string) => plain(a ?? "") === plain(b ?? "");
const sameChoices = (a?: string[], b?: string[]) => (a ?? []).map(plain).sort().join("|") === (b ?? []).map(plain).sort().join("|");

/**
 * The document compared with the version in use. A question the AI is sure about, or that has the same words, is matched; anything
 * doubtful is an "unsure" row the Admin answers (never decided here). Each question is matched once.
 */
export function compareForm(current: readonly CurrentField[], read: readonly ReadField[]): CompareRow[] {
  const free = new Map(current.map((c) => [c.name, c]));
  const match = new Map<ReadField, { field: CurrentField; sure: boolean }>();
  const take = (r: ReadField, field: CurrentField, sure: boolean) => { match.set(r, { field, sure }); free.delete(field.name); };
  // same words and the AI agrees; then the AI's own match (asked when another question has those very words); then the same words
  for (const r of read) { const c = r.matches ? free.get(r.matches) : undefined; if (c && plain(c.label) === plain(r.label)) take(r, c, true); }
  const twin = (r: ReadField) => [...free.values()].some((x) => x.name !== r.matches && plain(x.label) === plain(r.label));
  for (const r of read) if (!match.has(r) && !r.matches) { const c = [...free.values()].find((x) => plain(x.label) === plain(r.label)); if (c) take(r, c, true); }
  for (const r of read) if (!match.has(r) && r.matches && free.has(r.matches)) take(r, free.get(r.matches)!, !twin(r) && (r.sure === true || likeness(r.label, free.get(r.matches)!.label) >= 1));
  for (const r of read) {
    if (match.has(r)) continue;
    const best = [...free.values()].map((c) => ({ c, s: likeness(r.label, c.label) })).sort((a, b) => b.s - a.s)[0];
    if (best && best.s >= 1) take(r, best.c, true); else if (best && best.s >= 0.5) take(r, best.c, false);
  }
  const rows: CompareRow[] = read.map((r, i) => {
    const m = match.get(r);
    if (!m) return { id: `new-${i}`, kinds: ["new"], read: r };
    if (!m.sure) return { id: `unsure-${m.field.name}`, kinds: ["unsure"], current: m.field, read: r };
    const kinds: RowKind[] = [];
    if (plain(r.label) !== plain(m.field.label)) kinds.push("renamed");
    if (r.type !== m.field.type || (r.type === "choice" && r.choices?.length && m.field.name.startsWith("x_") && !sameChoices(r.choices, m.field.choices))) kinds.push("type");
    if (r.required !== undefined && r.required !== m.field.required) kinds.push("required");
    if (r.help !== undefined && r.help.trim() && !sameWording(r.help, m.field.help)) kinds.push("wording");
    return { id: `same-${m.field.name}`, kinds: kinds.length ? kinds : ["same"], current: m.field, read: r };
  });
  for (const c of free.values()) rows.push({ id: `removed-${c.name}`, kinds: ["removed"], current: c });
  return rows;
}

/** The questions of the version in use, for the comparison (notes, tables and the declaration text are not questions). */
export function currentFields(sections: readonly unknown[], form: FormDelta | null, steps: readonly FormStep[] = ENROLMENT_STEPS): CurrentField[] {
  const out: CurrentField[] = [];
  for (const section of applyForm(sections as AnySection[], form, steps)) for (const f of section.fields as (AnyField & { added?: AddedField })[]) {
    if (["static", "table", "terms"].includes(f.type) || out.some((x) => x.name === f.name)) continue;
    out.push({ name: f.name, label: f.label, type: f.added?.type ?? toFieldType(f.type, f.options), choices: f.options, required: f.required === true, help: f.description, step: f.added?.step ?? steps.find((s) => section.fields.some((x) => x.name === s.anchor))?.id ?? section.title });
  }
  return out;
}

/** Skyline's optional questions a version can make required, with the answer that shows them (any other: add a new question). */
export const CAN_REQUIRE: Readonly<Record<string, FormCondition | null>> = { place_of_birth: null, ec_relationship: null, oshc_start_date: { field: "oshc_require", equals: ["Yes"] } };

const setChange = (form: FormDelta, name: string, change: FieldChange): FormDelta => ({ ...form, changed: { ...form.changed, [name]: { ...form.changed[name], ...change } } });
/** One confirmed change on a question of the version in use (an added field is edited itself, Skyline's own keeps a note of the change). */
export function changeField(form: FormDelta, name: string, change: FieldChange): FormDelta {
  const mine = form.added.find((f) => f.key === name);
  if (!mine) return setChange(form, name, change);
  const next = { ...mine, ...(change.label ? { label: change.label } : {}), ...(change.required !== undefined ? { required: change.required } : {}) };
  if (change.help !== undefined) next.help = change.help || undefined;
  return { ...form, added: form.added.map((f) => (f.key === name ? next : f)) };
}
export function removeField(form: FormDelta, name: string): FormDelta {
  // a question another one was shown by takes its condition with it
  const added = form.added.filter((f) => f.key !== name).map((f) => (f.showIf?.field === name ? { ...f, showIf: undefined } : f));
  if (name.startsWith("x_")) return { ...form, added };
  const changed = { ...form.changed }; delete changed[name];
  return { removed: form.removed.includes(name) ? form.removed : [...form.removed, name], changed, added };
}
export const keepField = (form: FormDelta, name: string): FormDelta => ({ ...form, removed: form.removed.filter((x) => x !== name) });

/** What a form version changes compared with another, in plain words. */
export function describeChange(before: FormDelta | null, after: FormDelta | null, labelOf: (name: string) => string): { added: string[]; removed: string[]; changed: string[]; wording: string[] } {
  const a = before ?? EMPTY_FORM, b = after ?? EMPTY_FORM;
  const label = (n: string) => b.added.find((f) => f.key === n)?.label ?? a.added.find((f) => f.key === n)?.label ?? labelOf(n);
  const added = [...b.added.filter((f) => !a.added.some((x) => x.key === f.key)).map((f) => f.label), ...a.removed.filter((n) => !b.removed.includes(n)).map(label)];
  const removed = [...a.added.filter((f) => !b.added.some((x) => x.key === f.key)).map((f) => f.label), ...b.removed.filter((n) => !a.removed.includes(n)).map(label)];
  const changed: string[] = [], wording: string[] = [];
  for (const f of b.added) {
    const old = a.added.find((x) => x.key === f.key);
    if (!old) continue;
    if (old.required !== f.required) changed.push(`${f.label}: ${f.required ? "required" : "optional"}`);
    if (old.type !== f.type || !sameChoices(old.choices, f.choices)) changed.push(`${f.label}: ${FIELD_TYPE_LABEL[f.type].toLowerCase()} answers changed`);
    if (old.by !== f.by || old.step !== f.step || JSON.stringify(old.showIf ?? null) !== JSON.stringify(f.showIf ?? null) || (old.link ?? "") !== (f.link ?? "")) changed.push(`${f.label}: where, when or by whom it is answered`);
    if (old.label !== f.label) wording.push(`${old.label} is now ${f.label}`); else if ((old.help ?? "") !== (f.help ?? "")) wording.push(`${f.label}: help text`);
  }
  for (const n of new Set([...Object.keys(a.changed), ...Object.keys(b.changed)])) {
    if (b.removed.includes(n) || a.removed.includes(n)) continue;
    const x = a.changed[n] ?? {}, y = b.changed[n] ?? {};
    if (x.required !== y.required) changed.push(`${label(n)}: ${y.required === undefined ? "as Skyline has it" : y.required ? "required" : "optional"}`);
    if ((x.label ?? "") !== (y.label ?? "")) wording.push(`${labelOf(n)} is now ${y.label ?? labelOf(n)}`); else if ((x.help ?? "") !== (y.help ?? "")) wording.push(`${label(n)}: help text`);
  }
  return { added, removed, changed, wording };
}
/** Fields changed = a major version; only wording = minor (the database works it out the same way: hr.document_form_facts). */
export const isMajor = (d: ReturnType<typeof describeChange>) => d.added.length + d.removed.length + d.changed.length > 0;

/* ------------------------------------------------------------------ the confirm screen: one decision at a time on a draft of the form */
/** A question of the draft as it stands in another form (undo, and one person's change kept over another's). */
export function resetField(form: FormDelta, base: FormDelta, name: string): FormDelta {
  const changed = { ...form.changed }; delete changed[name];
  if (base.changed[name]) changed[name] = base.changed[name];
  const old = base.added.find((f) => f.key === name);
  const added = old ? (form.added.some((f) => f.key === name) ? form.added.map((f) => (f.key === name ? old : f)) : [...form.added, old]) : form.added.filter((f) => f.key !== name);
  const removed = base.removed.includes(name) ? [...new Set([...form.removed, name])] : form.removed.filter((x) => x !== name);
  return { removed, changed, added };
}
const touched = (a: FormDelta, b: FormDelta) => [...new Set([...a.removed, ...b.removed, ...Object.keys(a.changed), ...Object.keys(b.changed), ...a.added.map((f) => f.key), ...b.added.map((f) => f.key)])];
const portion = (f: FormDelta, n: string) => JSON.stringify([f.removed.includes(n), f.changed[n] ?? null, f.added.find((x) => x.key === n) ?? null]);
/** Two people edited the same document: my changes put on top of the version the other one saved; `both` = the questions both changed. */
export function mergeForms(base: FormDelta, mine: FormDelta, theirs: FormDelta): { form: FormDelta; both: string[] } {
  let form = theirs; const both: string[] = [];
  for (const n of touched(base, mine)) {
    if (portion(base, n) === portion(mine, n)) continue;
    if (portion(base, n) !== portion(theirs, n) && portion(theirs, n) !== portion(mine, n)) both.push(n);
    form = resetField(form, mine, n);
  }
  return { form, both };
}
/** A question of the new document as a new field (the AI's suggestion, edited by the Admin before it goes live). */
export function newField(read: ReadField, form: FormDelta, options: { steps: readonly FormStep[]; who: readonly FilledBy[]; current: readonly CurrentField[] }): AddedField {
  const shownBy = read.showIf ? options.current.map((c) => ({ c, s: likeness(c.label, read.showIf!.label) })).sort((a, b) => b.s - a.s)[0] : undefined;
  return {
    key: fieldKey(read.label, [...form.added.map((f) => f.key), ...options.current.map((c) => c.name)]), label: read.label, type: read.type, ...(read.type === "choice" ? { choices: read.choices ?? [] } : {}),
    // rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): a new question is optional unless the document marks it required; the Admin decides.
    required: read.required === true, ...(read.help ? { help: read.help } : {}), step: options.steps.some((s) => s.id === read.step) ? read.step! : options.steps[options.steps.length - 1]?.id ?? DEFAULT_STEP,
    by: read.by && options.who.includes(read.by) ? read.by : options.who[0], ...(shownBy && shownBy.s >= 1 && read.showIf!.equals.length ? { showIf: { field: shownBy.c.name, equals: read.showIf!.equals } } : {}),
  };
}
/** Why a new or edited field cannot be saved yet ("" = fine; the database checks the same). */
export function fieldProblem(f: AddedField): string {
  if (!f.label.trim()) return "Give it a label.";
  if (f.type === "choice" && (f.choices ?? []).filter((c) => c.trim()).length < 2) return "Give it at least two choices.";
  if (f.showIf && !f.showIf.equals.some((e) => e.trim())) return "Choose the answer that shows it.";
  return "";
}
/** A made-up answer for the preview. */
export function sampleAnswer(f: AddedField): string {
  switch (f.type) {
    case "long_text": return "This is a made-up answer, long enough to run over more than one line, so the page can be checked with a real length of text in it.";
    case "number": return "12";
    case "date": return "2027-02-15";
    case "yes_no": return "Yes";
    case "choice": return f.choices?.[0] ?? "";
    case "file": return "made-up-document.pdf";
    case "signature": return "";
    default: return "Made-up answer";
  }
}

/** Why a detail a document fills in stays when a new version leaves it out ("" = it may go). The same list as hr.document_detail_reason. */
export const DETAIL_REASONS: readonly (readonly [string, string])[] = [
  ["(signature|declaration|sign_|signed|initial)", "it is signed there"],
  ["(fee|amount|price|deposit|discount|gst|total|payment|instal|commission|salary|pay|rate|hour|bank|bsb|abn|refund|scholarship)", "payment needs it"],
  ["(answers|course|qualification|unit|intake|start|commence|end_date|finish|duration|coe|voe|study)", "the course, intake, CoE or VoE needs it"],
  ["(passport|visa|usi|birth|dob)", "it identifies the person"],
  ["(name|email|phone|mobile|address|contact|reference|link|url|code)", "the person is named or contacted with it"],
];
// rule-policy: technical dynamic-documents 2026-12-24 owner (DYNAMIC-DOCUMENTS): the details a document in use keeps because something needs them; no configurable value.
export const detailReason = (need: string): string => /^([{[ ]*(institute|page)[.]|\{\{x_)/i.test(need) ? "" : DETAIL_REASONS.find(([words]) => new RegExp(words).test(need.toLowerCase()))?.[1] ?? "";
