// TEMPLATES-HUB: the variables a template uses; the code lives in _shared so the document-signing function checks AI designs with the same rules.
export { usedVariables, droppedVariables, type TemplateParts } from "../../supabase/functions/_shared/template-variables-used";

// ONE-DOCUMENT-FORM: a document rebuilt in the standard form keeps every variable its old version filled.
/** The variables the old text has and the new one does not (a |modifier or spaces do not make a difference). */
export const missingTokens = (before: string, after: string) => tokensOf(before).filter((tok) => !tokensOf(after).some((x) => same(x, tok)));
/** The variables written in a text: {{key}} (with any |modifier) and [Variable Name], as written. */
const tokensOf = (text: string) => [...new Set([...text.replace(/<[^>]*>/g, " ").matchAll(/\{\{[^{}]{1,80}\}\}|\[[A-Z][A-Za-z0-9 ]{1,40}\]/g)].map((m) => m[0]))];
const same = (a: string, b: string) => a.replace(/[\s{}[\]]/g, "").toLowerCase().split("|")[0] === b.replace(/[\s{}[\]]/g, "").toLowerCase().split("|")[0];
