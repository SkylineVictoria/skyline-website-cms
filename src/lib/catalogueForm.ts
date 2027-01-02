// FORMS-CATALOGUE (owner 2026-12-29: "we need to open form builder with fields"): a catalogue form is created as a draft fill-in form with
// questions already drafted, then opened in its Form Builder for an Admin to check. The questions come from the two AI steps Document Studio
// already has: the AI writer drafts the blank form, the document reader turns it into questions. Nothing is published.
// rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): a catalogue form is a draft with AI-drafted questions a person checks; the server checks the form; display and steps only.
import { aiWrite } from "@/lib/studioAi";
import { specOfContent } from "@/lib/studioForms";
import { createdField } from "@/lib/formQuestions";
import { signingAction } from "@/lib/signingApi";
import { studio, studioRel, type StudioVersion } from "@/lib/studioApi";
import type { TemplateContent } from "@/lib/studioTemplates";
import type { FormNeed } from "@/lib/formsNeeded";
import { EMPTY_FORM, type AddedField, type CurrentField, type FormDelta, type ReadField } from "../../supabase/functions/_shared/document-form";

const text = (html: string) => html.replace(/<(br|\/p|\/tr|\/li|\/h\d)[^>]*>/gi, "\n").replace(/<[^>]+>/g, " ").replace(/&nbsp;/g, " ").replace(/[ \t]+/g, " ").replace(/\n\s*\n+/g, "\n").trim();

/** Questions the AI suggests for a form (none when it cannot): each checked by the same reader as a file, for a person to check before publishing. */
/** Turns written form sections into questions (the reader used for a PDF or Word file); duplicates by label are skipped. */
async function readQuestions(html: string, start: FormDelta, versions: StudioVersion[], name: string, limit: number): Promise<FormDelta> {
  const spec = specOfContent({ title: name, form: start, form_kind: "custom_form", blocks: [], variables: [] }, versions);
  if (!spec || !html.trim()) return start;
  const read = await signingAction<{ fields: ReadField[] }>({ action: "document_read", blank: true, text: text(html), pages: [], current: [], steps: spec.steps.map((s) => ({ id: s.id, label: s.label })), who: spec.who });
  const types = spec.types ?? [];
  let form = start;
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): suggested questions a person checks before publishing; display and steps only.
  for (const r of (read.fields ?? []).slice(0, limit)) {
    if (form.added.some((x) => x.label.trim().toLowerCase() === r.label.trim().toLowerCase())) continue;
    const one = types.includes(r.type) ? r : { ...r, type: "text" as const };
    const made: AddedField = createdField(one, form, spec, form.added.map((x) => ({ name: x.key, label: x.label, type: x.type, required: x.required, choices: x.choices }) as CurrentField));
    form = { ...form, added: [...form.added, made] };
  }
  return form;
}

/** Questions the AI suggests for a form (none when it cannot), for a person to check before publishing. */
export async function suggestQuestions(name: string, purpose: string, versions: StudioVersion[], start: FormDelta = EMPTY_FORM): Promise<FormDelta> {
  try {
    // the person filling it in is known from their workspace: their name and contact details are not asked again
    const ask = `The questions of the "${name}" form of an Australian RTO (${purpose}). List only what this form must ask, each with a label and an answer line; use Yes / No or a list of choices where the answer is one of a few. Do not ask for the person's name, email or student number: the system knows who is filling it in. No headings for the college, no signature block.`;
    return await readQuestions((await aiWrite("form_component", ask.slice(0, 1000), ""))[0]?.html ?? "", start, versions, name, 30);
  } catch { return start; /* no suggestions: questions are added by hand */ }
}

/** FULL-FORM (owner 2026-12-29: "how do you think a staff registration form exists without name … also no sign"): every question of the
 *  complete form, written section by section (the AI writer takes a short request each), read into questions in one go. Errors are passed on. */
// rule-policy: technical full-form 2026-12-29 owner (FULL-FORM): the AI drafts every section; a person checks them before Save and publish; display and steps only.
export async function fullFormQuestions(name: string, sections: string[], versions: StudioVersion[]): Promise<FormDelta> {
  const parts = await Promise.all(sections.map((sec) => aiWrite("form_component", `${sec} Form: "${name}" of an Australian RTO. One row per question: the label, then the kind of answer (text, Yes / No, choices listed, date, number, file upload). No college heading, no signature.`.slice(0, 1000), "").then((o) => o[0]?.html ?? "", () => "")));
  const html = parts.filter(Boolean).join("\n");
  if (!html) throw new Error("The AI writer did not answer: try again in a moment.");
  return readQuestions(html, EMPTY_FORM, versions, name, 70);
}

/** Makes the draft form and returns its id and how many questions were drafted (0 when the AI could not draft them). */
export async function createCatalogueForm(f: FormNeed, versions: StudioVersion[]): Promise<{ item: string; drafted: number }> {
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): one draft with suggested questions, in its department; nothing published; display and steps only.
  const base: TemplateContent = { title: f.name, form: EMPTY_FORM, form_kind: "custom_form", blocks: [], variables: [] };
  // FORM-STEPS (owner 2026-12-29: "create must open with new language from AI"): the new form opens on its Full Form, where the AI writes it whole
  const form = EMPTY_FORM; void versions;
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): one draft with suggested questions, in its department; nothing published; display and steps only.
  const r = await studio<{ item: string }>("create", { kind: "form_template", name: f.name, description: `A form for the ${f.policy}.`, content: { ...base, form } });
  await studioRel("set_scope", { item: r.item, department: f.dept }).catch(() => undefined);
  return { item: r.item, drafted: form.added.length };
}

// VARIABLES-FIRST (owner 2027-01-02: "ask first variables in policy and form and then create full policy and form"): what the form must
// ask is given first, one question a line, and the form is created with those questions already in its Form Builder.
// rule-policy: technical variables-first 2027-01-02 owner (VARIABLES-FIRST): the variables are asked first, then the whole policy or form is made with them; the server checks and keeps them; no configurable value.
/** The kind of answer a question line asks for, from its own words: "(yes/no)", "(date)", "(number)", "(file)", "(signature)", "(long)", or choices after a colon. */
export function questionFromLine(line: string): ReadField | null {
  const raw = line.replace(/^[\s\-*\d.)]+/, "").trim();
  if (raw.length < 2) return null;
  const kind = /\((yes\s*\/\s*no|date|number|file|upload|signature|long)\)\s*$/i.exec(raw)?.[1]?.toLowerCase().replace(/\s+/g, "") ?? "";
  const body = (kind ? raw.replace(/\s*\([^)]*\)\s*$/, "") : raw).trim();
  const choice = /^(.{2,120}?):\s*(.+)$/.exec(body);
  const options = choice ? choice[2].split(/\s*[,;]\s*/).map((c) => c.trim()).filter(Boolean) : [];
  if (!kind && choice && options.length >= 2) return { label: choice[1].trim().slice(0, 160), type: "choice", choices: options.slice(0, 20) };
  const type = kind === "yes/no" ? "yes_no" : kind === "date" ? "date" : kind === "number" ? "number" : kind === "file" || kind === "upload" ? "file" : kind === "signature" ? "signature" : kind === "long" ? "long_text" : "text";
  return { label: body.slice(0, 160), type };
}

/** The questions of a new form, from the lines typed (duplicates by label are skipped; at most 60). */
export function questionsFromLines(name: string, lines: string[], versions: StudioVersion[]): FormDelta {
  const spec = specOfContent({ title: name, form: EMPTY_FORM, form_kind: "custom_form", blocks: [], variables: [] }, versions);
  if (!spec) return EMPTY_FORM;
  const types = spec.types ?? [];
  let form = EMPTY_FORM;
  for (const read of lines.map(questionFromLine).filter((r): r is ReadField => Boolean(r)).slice(0, 60)) {
    if (form.added.some((x) => x.label.trim().toLowerCase() === read.label.trim().toLowerCase())) continue;
    const one = types.includes(read.type) ? read : { ...read, type: "text" as const };
    const made: AddedField = createdField(one, form, spec, form.added.map((x) => ({ name: x.key, label: x.label, type: x.type, required: x.required, choices: x.choices }) as CurrentField));
    form = { ...form, added: [...form.added, made] };
  }
  return form;
}
