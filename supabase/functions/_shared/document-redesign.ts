// REPLACE-WIZARD AI design (owner 2026-12-24: "Only Allow AI to generate new Design or upload pdf and show if any variable is mismatch"):
// a new design of a written document's body. The AI gets the body HTML (pictures swapped for short markers, so no picture data leaves),
// a style, and the variables it must keep; its answer is checked here: every variable of the version in use, exactly once or more, and
// no new ones. A design that fails goes back with the reasons (up to three tries); the wizard still shows any mismatch before publishing.
// Runtime-neutral: document-signing (Deno) and the offline tests (Node) load it.
import { usedVariables } from "./template-variables-used.ts";

// DESIGN-PICKER (owner 2026-12-24: "give user 5 ui design to pick at time and he can choose another 5 and so on"): fifteen looks, five
// at a time; after the fifteenth the wizard asks again with a variation number, so every round looks different.
// rule-policy: technical design-picker 2026-12-24 owner (DESIGN-PICKER): design looks and the variation number; no configurable value.
export const DESIGN_STYLES = ["formal", "modern", "compact", "classic", "minimal", "bold", "elegant", "corporate", "friendly", "boxed",
  "two-column", "timeline", "letterhead", "banded", "airy"] as const;
export type DesignStyle = typeof DESIGN_STYLES[number];
const BRIEF: Record<DesignStyle, string> = {
  formal: "formal and traditional: clear numbered headings, generous spacing, bordered tables for key facts, a calm dark navy accent colour",
  modern: "modern and clean: short headings, a single accent colour, key facts in a two-column table without heavy borders, short paragraphs",
  compact: "compact and easy to scan: fewer, tighter paragraphs, bulleted lists for conditions, key facts in a small table, fits on fewer pages",
  classic: "classic business letter: left-aligned, plain serif-like feel through spacing, underlined section titles, no coloured backgrounds",
  // rule-policy: technical design-picker 2026-12-24 owner (DESIGN-PICKER): design looks and the variation number; no configurable value.
  minimal: "minimal: lots of white space, small grey section labels in capitals, thin horizontal rules between sections, no tables unless needed",
  bold: "bold: large dark headings, a strong orange accent bar (background-color) behind each section title in white text, key facts highlighted",
  elegant: "elegant: centred title, refined spacing, a deep burgundy accent colour, italic subheadings, thin borders",
  corporate: "corporate report: numbered sections 1, 1.1, a summary table at the top with the key facts, blue-grey header cells",
  // rule-policy: technical design-picker 2026-12-24 owner (DESIGN-PICKER): design looks and the variation number; no configurable value.
  friendly: "friendly and welcoming: warm short sentences, a teal accent colour, headings phrased plainly, checklists for what to do next",
  boxed: "boxed: each section inside a light grey box (background-color and padding) with a coloured left border, compact headings",
  "two-column": "two-column feel: key facts in a two-column table (label | value) for each section, labels in bold grey, values plain",
  timeline: "step by step: sections presented as numbered steps in order, each step with a short bold title and its details below",
  letterhead: "official letter: date and reference at the top right, a formal greeting, body in paragraphs, a clear sign-off block at the end",
  banded: "banded: alternating very light shaded rows in every table, a dark green accent colour for headings, clear spacing",
  airy: "light and airy: large line spacing, small headings in an accent purple, short paragraphs, facts as short bulleted lists",
};

/** Pictures are replaced by markers before the AI sees the body, and put back after (data URIs can be large; nothing of them is sent). */
export function protectImages(html: string): { html: string; images: string[] } {
  const images: string[] = [];
  const out = html.replace(/<img\b[^>]*>/gi, (tag) => { images.push(tag); return `<img src="IMAGE${images.length}">`; });
  return { html: out, images };
}
export function restoreImages(html: string, images: string[]): string {
  return html.replace(/<img\b[^>]*\bsrc="IMAGE(\d+)"[^>]*>/gi, (tag, n) => images[Number(n) - 1] ?? "");
}

/** Variables of the version in use that the design lost, and variables it made up. */
export function designProblems(before: string, after: string): { missing: string[]; added: string[] } {
  const a = usedVariables({ body_html: before }), b = usedVariables({ body_html: after });
  return { missing: a.filter((v) => !b.includes(v)), added: b.filter((v) => !a.includes(v)) };
}

/** LOGI-DESIGN: what the administrator asked in Logi (the latest message, the earlier ones, and whether a design idea picture is attached). */
export interface DesignAsk { instruction?: string; earlier?: string[]; picture?: boolean; changing?: boolean }
// rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): a Logi message is up to 1500 characters, the last 8 earlier ones are sent; no configurable value.
export function cleanAsk(v: unknown): DesignAsk {
  const o = (v && typeof v === "object" ? v : {}) as Record<string, unknown>;
  const text = (x: unknown) => (typeof x === "string" ? x.replace(/\s+/g, " ").trim().slice(0, 1500) : "");
  return {
    instruction: text(o.instruction),
    earlier: Array.isArray(o.earlier) ? o.earlier.map(text).filter(Boolean).slice(-8) : [],
    picture: o.picture === true, changing: o.changing === true,
  };
}

export function designPrompt(html: string, style: DesignStyle, problems: string[], variant = 0, ask: DesignAsk = {}): string {
  const vars = usedVariables({ body_html: html });
  const said = (ask.instruction ?? "").trim();
  return [
    "You are a senior document designer for an Australian registered training organisation. Redesign the body of the document below.",
    ...(said ? [
      // rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): the admin's Logi messages steer the design (a change keeps the rest); no configurable value.
      ask.changing ? "The administrator picked the design below and asks you to change it. Keep what they did not ask to change."
        : "The administrator described the design they want. Follow it closely; it matters more than the style below.",
      ...((ask.earlier ?? []).length ? ["What they asked earlier in this conversation (oldest first):", ...(ask.earlier ?? []).map((t) => `- ${t}`)] : []),
      // rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): the admin's latest Logi message is sent as written; no configurable value.
      `The administrator now asks: ${said}`,
    ] : []),
    // rule-policy: technical logi-design 2026-12-25 owner (LOGI-DESIGN): a design idea picture guides the look only; no configurable value.
    ...(ask.picture ? ["A picture of a design the administrator likes is attached: take its layout, colours and feel, not its words."] : []),
    ...(said && ask.changing ? [] : [`Style: ${BRIEF[style]}.`]),
    ...(variant > 0 ? [`This is variation ${variant} of this style: choose a clearly different layout, colour and heading treatment from the usual one.`] : []),
    "Keep the meaning and every fact; you may improve the order, headings, layout and wording for clarity, in Australian English.",
    `Keep every variable exactly as written, including its braces or square brackets and any |modifier: ${vars.join(", ") || "(none)"}.`,
    "Keep every {{#each ...}} / {{/each}} and {{#if ...}} / {{/if}} pair around the content it repeats or shows. Add no new variables.",
    "Keep every <img src=\"IMAGEn\"> marker once, unchanged.",
    "Use only this HTML: p, h1-h4, ul, ol, li, table, tr, td, th, strong, em, u, br, hr, blockquote, and style attributes for text-align, color,",
    "background-color, font-size, padding, border, width and margin. No fonts, scripts, classes, links to other sites or page headers / footers.",
    ...(problems.length ? ["Your previous design failed these checks; fix them:", ...problems.map((p) => `- ${p}`)] : []),
    "Return only the HTML of the body.",
    "",
    "Document body:",
    html,
  ].join("\n");
}

/** Strips a code fence the model may wrap the HTML in. */
export const cleanDesign = (text: string) => text.trim().replace(/^```(?:html)?\s*/i, "").replace(/\s*```$/, "").trim();

/**
 * One design in the given style, checked; `ask` sends a prompt to the model and returns its text. Returns the design with any variables
 * still missing or added after three tries (the wizard shows them), or throws when the model gave no usable answer.
 */
export async function redesign(html: string, style: DesignStyle, ask: (prompt: string) => Promise<string>, variant = 0, wish: DesignAsk = {}): Promise<{ html: string; missing: string[]; added: string[]; tries: number }> {
  const { html: safe, images } = protectImages(html);
  let problems: string[] = [];
  let best: { html: string; missing: string[]; added: string[]; tries: number } | null = null;
  for (let tries = 1; tries <= 3; tries++) {
    const answer = cleanDesign(await ask(designPrompt(safe, style, problems, variant, wish)));
    if (!answer || !/<\w/.test(answer)) { problems = ["The answer was not HTML."]; continue; }
    const check = designProblems(safe, answer);
    const lostImages = images.map((_, i) => `IMAGE${i + 1}`).filter((m) => !answer.includes(`"${m}"`));
    const result = { html: restoreImages(answer, images), ...check, tries };
    if (!best || check.missing.length + check.added.length < best.missing.length + best.added.length) best = result;
    if (!check.missing.length && !check.added.length && !lostImages.length) return result;
    problems = [
      ...check.missing.map((v) => `${v} is missing: put it back where it belongs.`),
      ...check.added.map((v) => `${v} is not a variable of this document: remove it.`),
      ...lostImages.map((m) => `The picture marker ${m} is missing.`),
    ];
  }
  if (!best) throw new Error("The AI designer gave no usable design. Please try again.");
  return best;
}
