import { usedVariables, type TemplateParts } from "./templateVariablesUsed";

/**
 * REPLACE-WIZARD (owner 2026-12-24: "build the wizard"): what a new version of a document fills compared with the version in use.
 * kept = filled by both; missing = the current version fills it, the new one does not (must be fixed before publishing);
 * added = only the new one fills it (allowed: it shows as a new detail). Relative imports only: the offline tests load this file.
 */
export interface VariableGaps { kept: string[]; missing: string[]; added: string[] }
export function compareVariables(before: TemplateParts, after: TemplateParts): VariableGaps {
  const a = usedVariables(before), b = new Set(usedVariables(after));
  return { kept: a.filter((v) => b.has(v)), missing: a.filter((v) => !b.has(v)), added: [...b].filter((v) => !a.includes(v)).sort() };
}

const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
/** A pattern that finds a variable as written in the text: {{ key|modifier }} with any spacing, or [Name]. */
function tokenPattern(token: string): RegExp {
  const curly = /^\{\{(.+)\}\}$/.exec(token);
  if (curly) return new RegExp(`\\{\\{\\s*${escape(curly[1]).replace(/\\ /g, "\\s+")}\\s*(\\|[^}]*)?\\}\\}`, "gi");
  return new RegExp(escape(token), "g");
}
/** Writes `oldToken` wherever the new version has `newToken` (the new wording named the same detail differently). */
export function writeInstead(html: string, newToken: string, oldToken: string): string {
  return html.replace(tokenPattern(newToken), oldToken);
}
/** The text of a closing block for an opening one ({{#each courses}} -> {{/each}}). */
const closing = (token: string) => { const m = /^\{\{#(\w+)/.exec(token); return m ? `{{/${m[1]}}}` : ""; };
/** Adds the missing variables in a paragraph at the end, so the new version still fills them; staff move them in the editor later. */
export function addAtEnd(html: string, tokens: string[]): string {
  if (!tokens.length) return html;
  return `${html}<p>${tokens.map((t) => `${t}${closing(t)}`).join(" ")}</p>`;
}
/** Boxes of a PDF document that sit on a page the new PDF no longer has (pages are counted from 1). */
export function fieldsPastLastPage<T extends { page: number }>(fields: T[], pages: number): T[] {
  return fields.filter((f) => f.page > pages);
}
