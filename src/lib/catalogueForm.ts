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
/** full: FULL-FORM (owner 2026-12-29: "how do you think a staff registration form exists without name … also no sign"): the whole form, from the
 *  person's own details to the signature, following the guide given; errors are passed on instead of giving back no questions. */
export async function suggestQuestions(name: string, purpose: string, versions: StudioVersion[], start: FormDelta = EMPTY_FORM, full?: string): Promise<FormDelta> {
  const base: TemplateContent = { title: name, form: start, form_kind: "custom_form", blocks: [], variables: [] };
  let form: FormDelta = start;
  try {
    const spec = specOfContent(base, versions);
    if (spec) {
      // the person filling it in is known from their workspace: their name and contact details are not asked again
      const ask = full ? `Every question of the complete "${name}" form of an Australian RTO, in the order the form asks them. ${full} Give each question as a label followed by an answer line, and say Yes / No, a list of choices, a date, a file upload or a signature where that is the answer. End with a Signature question.`.slice(0, 1800) : `The questions of the "${name}" form of an Australian RTO (${purpose}). List only what this form must ask, each with a label and an answer line; use Yes / No or a list of choices where the answer is one of a few. Do not ask for the person's name, email or student number: the system knows who is filling it in. No headings for the college, no signature block.`.slice(0, 1000);
      const html = (await aiWrite("form_component", ask, ""))[0]?.html ?? "";
      if (html) {
        const read = await signingAction<{ fields: ReadField[] }>({ action: "document_read", blank: true, text: text(html), pages: [], current: [], steps: spec.steps.map((s) => ({ id: s.id, label: s.label })), who: spec.who });
        const types = spec.types ?? [];
    // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): suggested questions a person checks before publishing; display and steps only.
        for (const r of (read.fields ?? []).slice(0, full ? 60 : 30)) {
          if (form.added.some((x) => x.label.trim().toLowerCase() === r.label.trim().toLowerCase())) continue;
          const one = types.includes(r.type) ? r : { ...r, type: "text" as const };
          const made: AddedField = createdField(one, form, spec, form.added.map((x) => ({ name: x.key, label: x.label, type: x.type, required: x.required, choices: x.choices }) as CurrentField));
          form = { ...form, added: [...form.added, made] };
        }
      }
    }
  } catch (e) { if (full) throw e; /* no suggestions: questions are added by hand */ }
  return form;
}

/** Makes the draft form and returns its id and how many questions were drafted (0 when the AI could not draft them). */
export async function createCatalogueForm(f: FormNeed, versions: StudioVersion[]): Promise<{ item: string; drafted: number }> {
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): one draft with suggested questions, in its department; nothing published; display and steps only.
  const base: TemplateContent = { title: f.name, form: EMPTY_FORM, form_kind: "custom_form", blocks: [], variables: [] };
  const form = await suggestQuestions(f.name, `for its ${f.policy}`, versions);
  // rule-policy: technical forms-catalogue 2026-12-29 owner (FORMS-CATALOGUE): one draft with suggested questions, in its department; nothing published; display and steps only.
  const r = await studio<{ item: string }>("create", { kind: "form_template", name: f.name, description: `A form for the ${f.policy}.`, content: { ...base, form } });
  await studioRel("set_scope", { item: r.item, department: f.dept }).catch(() => undefined);
  return { item: r.item, drafted: form.added.length };
}
