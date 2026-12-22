/**
 * TEMPLATES-HUB (owner 2026-12-22: "allow to be replaced with same variable in case user dont like preview"): the variables a template
 * uses, read from every part of it ({{name}} placeholders and [Variable] tokens in the title, subject, text, header, footer and
 * sender-filled fields). A replacement must keep them, so it fills the same details as the template it replaces.
 */
export interface TemplateParts {
  title?: string | null; subject?: string | null; body?: string | null; body_html?: string | null;
  header_html?: string | null; footer_html?: string | null; fields?: Array<{ role?: string; value?: string }> | null;
}
export function usedVariables(t: TemplateParts): string[] {
  const text = [t.title, t.subject, t.body, t.body_html, t.header_html, t.footer_html, ...(t.fields ?? []).filter((f) => f.role === "sender").map((f) => f.value)]
    .filter(Boolean).join("\n").replace(/<[^>]+>/g, " ");
  const found = new Set<string>();
  for (const m of text.matchAll(/\{\{\s*([A-Za-z][\w.]*)\s*\}\}/g)) found.add(`{{${m[1]}}}`);
  for (const m of text.matchAll(/\[([A-Z][A-Za-z0-9 ]{1,40})\]/g)) found.add(`[${m[1].trim()}]`);
  return [...found].sort();
}
/** The variables of `before` that `after` no longer uses. */
export const droppedVariables = (before: string[], after: TemplateParts) => {
  const now = new Set(usedVariables(after));
  return before.filter((v) => !now.has(v));
};
