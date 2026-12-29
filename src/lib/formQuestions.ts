// STUDIO-FORMS (owner 2026-12-28): how a question is made and what may be switched, shared by Documents & Signatures and Document Studio.
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
import type { FormSpec } from "@/lib/documentForms";
import { CAN_REQUIRE, currentFields, newField, type AddedField, type CurrentField, type FormDelta, type ReadField } from "../../supabase/functions/_shared/document-form";

/** Whether a question of Skyline's own form can be switched between required and optional. */
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
export const canSwitchField = (f: CurrentField, skyline: CurrentField[], why: string) => (f.name.startsWith("x_") || !why) && (f.name.startsWith("x_") || f.name in CAN_REQUIRE || Boolean(skyline.find((s) => s.name === f.name)?.required));
/** STUDIO-SIMPLE (owner 2026-12-29: "optional to mandatory like Google Forms"): which way a question of Skyline's own form can be switched.
 *  An optional question can be made required wherever the form can ask for it; one SLIT's records need stays required; one made required here can go back. */
// rule-policy: technical studio-forms 2026-12-29 owner (STUDIO-FORMS): the switch follows what the server accepts (fixed rules STUDIO-FORMS); no configurable value.
export const requiredSwitch = (f: CurrentField, skyline: CurrentField[], why: string): { on: boolean; off: boolean } => {
  if (f.name.startsWith("x_")) return { on: true, off: true };
  const own = skyline.find((s) => s.name === f.name);
  // rule-policy: technical studio-forms 2026-12-29 owner (STUDIO-FORMS): the Required switch follows what the server accepts (fixed rules STUDIO-FORMS); no configurable value.
  return { on: Boolean(own) || f.name in CAN_REQUIRE, off: !why || own?.required === false };
};
/** A question read from a document or typed by hand; a letter's question is always answered. */
// rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): forms managed in Document Studio as the server enforces them (fixed rules STUDIO-FORMS); no configurable value.
export const createdField = (read: ReadField, form: FormDelta, spec: FormSpec, current: CurrentField[]): AddedField => { const made = newField(read, form, { steps: spec.steps, who: spec.who, current }); return spec.letter ? { ...made, required: true, showIf: undefined } : made; };
/** A question added by hand: its own name for good, so one added in another document, by another Admin or in a later version is never taken for this one. */
export const questionByHand = (form: FormDelta, spec: FormSpec): AddedField => ({ ...createdField({ label: "New question", type: "text" }, form, spec, currentFields(spec.sections, form, spec.steps)), key: `x_new_question_${Array.from(crypto.getRandomValues(new Uint8Array(10)), (b) => String.fromCharCode(97 + (b % 26))).join("")}` });
