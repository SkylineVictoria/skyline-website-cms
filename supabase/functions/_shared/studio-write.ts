// STUDIO-AI-HELP (owner 2026-12-25: "make AI help everywhere so its easy for user to click and select ... make it admin friendly"):
// Document Studio asks the AI for three ready-to-use versions of a component's wording (a body, clause, policy, declaration, signature
// block, header, footer or email part). The admin clicks one to put it in the editor; nothing is saved until they save. Only the
// admin's request, the component kind and the organisation's public name go to the AI, never a person's data.
// Runtime-neutral: document-signing (Deno) and the offline tests (Node) load it.

// rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): the component kinds the AI may write; no configurable value.
export const STUDIO_WRITE_KINDS = ["body", "policy", "clause", "declaration", "signature_block", "header", "footer", "email_component", "form_component"] as const;
export type StudioWriteKind = typeof STUDIO_WRITE_KINDS[number];

const WHAT: Record<StudioWriteKind, string> = {
  body: "the main body of a document or letter (headings, paragraphs, tables where they help)",
  // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
  // POLICY-WRITER (owner 2026-12-28): a whole policy an auditor would accept, not an outline
  policy: "a complete policy of an Australian RTO (h2 title, numbered h3 sections, numbered policy statements and procedure steps with timeframes, responsibilities, the exact legislation and standards it meets, records, review and version control, the version written only as {{document.version}}, never a number); no gaps or \"…\" left to fill",
  clause: "one reusable clause (a short heading and one to four paragraphs)",
  declaration: "a declaration the reader agrees to, as a short list of statements beginning 'I declare that' or 'I understand that'",
  signature_block: "a signature block: name, signature line, date line and position, laid out as a two-column table",
  header: "a page header: organisation name, contact line and registration codes in one or two compact lines (a table is fine)",
  footer: "a page footer: one or two small lines with the organisation's legal name, registration codes and contact details",
  email_component: "a reusable part of an email (for example a greeting, a closing or a contact section), short and friendly",
  form_component: "a reusable form section with clear labels and blank answer lines (use a table for label | answer)",
};

export interface StudioWriteInput { kind: StudioWriteKind; ask: string; html: string; organisation: string }
export interface StudioWriteOption { name: string; html: string }

/** The request as the AI sees it. */
export function studioWritePrompt(input: StudioWriteInput): string {
  return [
    `You write content for an Australian vocational college's document system (organisation: ${input.organisation || "the college"}).`,
    `Write ${WHAT[input.kind]}.`,
    // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): one-click suggestions in Document Studio; display only.
    `The administrator asked: ${input.ask || "a good standard version"}.`,
    input.html.trim() ? `The current content (improve on it, keep any {{placeholders}} it has):\n${input.html}` : "",
    "Rules: plain Australian English; simple HTML only (p, h2, h3, strong, em, ul, ol, li, table, tr, td, th, br, hr, span with inline style for colour);",
    "no <script>, no <style> blocks, no images, no links; details that change per person or document are placeholders in double braces with",
    "short snake_case names, e.g. {{student_name}}, {{course_name}}, {{start_date}}, {{organisation_name}}; never invent a real person's details.",
    "Return ONLY a JSON array of exactly three options, each different in tone or layout: [{\"name\": \"a short name for the option\", \"html\": \"...\"}].",
  ].filter(Boolean).join("\n");
}

/** The AI's answer read as up to three options (anything that is not a usable option is left out). */
export function readStudioWrite(text: string): StudioWriteOption[] {
  const raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const start = raw.indexOf("["), end = raw.lastIndexOf("]");
  if (start < 0 || end <= start) return [];
  let parsed: unknown;
  try { parsed = JSON.parse(raw.slice(start, end + 1)); } catch { return []; }
  if (!Array.isArray(parsed)) return [];
  return parsed.flatMap((o) => {
    const name = typeof o?.name === "string" ? o.name.trim().slice(0, 60) : "";
    const html = typeof o?.html === "string" ? o.html.replace(/<\s*(script|style|iframe|object|embed)\b[\s\S]*?(<\/\s*\1\s*>|$)/gi, "").trim() : "";
    // rule-policy: technical studio-ai-help 2026-12-25 owner (STUDIO-AI-HELP): an option is at most 100,000 characters; no configurable value.
    return html && html.length <= 100_000 ? [{ name: name || "Option", html }] : [];
  }).slice(0, 3);
}

/** Checks the request, asks the AI (one retry when the answer cannot be read) and returns the options. */
export async function studioWrite(body: Record<string, unknown>, ask: (prompt: string) => Promise<string>): Promise<{ options: StudioWriteOption[] }> {
  const kind = (STUDIO_WRITE_KINDS as readonly unknown[]).includes(body.kind) ? body.kind as StudioWriteKind : null;
  if (!kind) throw new Error("The AI writer cannot write this kind of component.");
  const input: StudioWriteInput = {
    kind,
    ask: typeof body.ask === "string" ? body.ask.trim().slice(0, 1000) : "",
    html: typeof body.html === "string" ? body.html.slice(0, 100_000) : "",
    organisation: typeof body.organisation === "string" ? body.organisation.trim().slice(0, 120) : "",
  };
  const prompt = studioWritePrompt(input);
  for (let tries = 0; tries < 2; tries++) {
    const options = readStudioWrite(await ask(prompt));
    if (options.length) return { options };
  }
  throw new Error("The AI writer could not write options just now. Please try again.");
}
