// STUDIO-DRAFT (owner 2026-12-26: "Create with Logi"): Logi drafts a whole document from what is already approved, and the result
// becomes a working draft for review (never published). What goes to the AI: the purpose typed here, the organisation's public
// name and codes, the language profile, the catalogue's variable names, approved policy / clause titles with their first lines, and
// the requirement titles the Regulatory Register lists for the document. No student, staff or signing data.
// rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): how a Logi draft is assembled into a working draft (fixed rules STUDIO-DRAFT); no configurable value.
import { signingAction } from "@/lib/signingApi";
import { orgForAi } from "@/lib/designChat";
import { compliance, type Matrix } from "@/lib/studioCompliance";
import { letterheadFor, loadCatalogue } from "@/lib/studioTemplates";
import { composedTokens, newId, type Block, type TemplateContent, type Variable } from "@/lib/studioAssembly";
import { versionInUse, defaultOf, studio, studioRel, type Ref, type StudioDefault, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";

export interface DraftAsk { kind: "document_template" | "email_template" | "form_template"; name: string; purpose: string; docType: string; audience: { student_type?: string; cricos?: boolean; under_18?: boolean };
  /** Another letterhead picked on purpose; null for none; left out for the default. */
  letterhead?: Ref | null }
export interface DraftNotes { sections: number; missing: string[]; flags: string[]; questions: string[]; uncovered: string[]; prompt: string }
interface DraftAnswer {
  title: string; subject?: string; variables: string[]; missing: string[]; questions: string[]; flags: string[]; uncovered: string[]; prompt: string;
  sections: Array<{ heading: string; type: "text" | "part"; html?: string; part?: { item: string; version: string }; requirements: string[] }>;
}
const plain = (html: string | undefined) => (html ?? "").replace(/<[^>]*>/g, " ").replace(/\s+/g, " ").trim();
const PART_KINDS: StudioKind[] = ["policy", "clause", "declaration", "signature_block", "body"];

/** Makes the item, asks Logi, and leaves the draft in the admin's working copy. Returns the item and Logi's notes. */
export async function createWithLogi(ask: DraftAsk, items: StudioItem[], versions: StudioVersion[], defaults: StudioDefault[]): Promise<{ item: string; notes: DraftNotes }> {
  const latest = (id: string) => versionInUse(versions, id);
  const parts = items.filter((i) => PART_KINDS.includes(i.kind) && i.status === "active").flatMap((i) => { const v = latest(i.id); return v ? [{ item: i.id, version: v.id, name: i.name, kind: i.kind, excerpt: plain(v.content.html).slice(0, 400), html: v.content.html ?? "" }] : []; });
  const langId = defaultOf(defaults, "language_profile", "", ask.docType);
  const lang = langId ? latest(langId)?.content : undefined;
  const [catalogue, org] = await Promise.all([loadCatalogue(), orgForAi()]);
  // the item starts with one placeholder line (a document is never empty); Logi's draft replaces it in the working copy
  const start: Block[] = [{ type: "text", html: "<p>Logi is drafting this document.</p>", label: "Draft" }];
  const blank = (ask.kind === "email_template" ? { variables: [], blocks: start, email: { subject: ask.name, html: "<p>Logi is drafting this email.</p>" } } : { variables: [], blocks: start }) as TemplateContent;
  const made = await studio<{ item: string }>("create", { kind: ask.kind, name: ask.name, description: ask.purpose.slice(0, 1000), content: blank });
  await studioRel("set_scope", { item: made.item, doc_type: ask.docType });
  await compliance("context", { item: made.item, context: ask.audience });
  const matrix = await compliance<Matrix>("matrix", { item: made.item });
  const answer = await signingAction<DraftAnswer>({
    action: "studio_draft", kind: ask.kind, purpose: ask.purpose, doc_type: ask.docType, audience: ask.audience, organisation: org,
    language: { language: typeof lang?.language === "string" ? lang.language : "en-AU", tone: lang?.tone ?? "", date_format: lang?.date_format ?? "", terms: lang?.terms ?? [] },
    variables: catalogue.map((c) => ({ key: c.key, label: c.label, type: c.type })),
    parts: parts.map(({ html: _html, ...p }) => p),
    requirements: matrix.rows.map((r) => ({ id: r.requirement, clause_ref: r.clause_ref, title: r.title, source_title: r.source_title, obligation: r.obligation })),
  });
  // the working draft: inherited letterhead, Logi's text sections, approved parts linked (never copied), variables from the catalogue
  // a variable prints by its own short name (no dots); its value comes from the catalogue field
  const local = (key: string) => key.replace(/[^a-z0-9]+/g, "_");
  const keys = new Set(answer.variables.map(local));
  const blocks: Block[] = answer.sections.map((s) => {
    if (s.type === "part" && s.part) { for (const k of composedTokens(versions, s.part)) keys.add(local(k)); return { type: "part", part: { ...s.part, mode: "follow" }, label: s.heading }; }
    return { type: "text", html: (s.html ?? "").replace(/\{\{\s*([a-z0-9_.]+)\s*\}\}/g, (_m, k: string) => `{{${local(k)}}}`), label: s.heading };
  });
  const variables: Variable[] = catalogue.filter((c) => keys.has(local(c.key))).map((c) => ({ id: newId(), key: local(c.key), label: c.label, type: c.type, source: { kind: "record", field: c.key }, required: true, missing: "block" }));
  // the letterhead chosen in the wizard, else the approved default that applies (never forced on an email)
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const lh = ask.kind === "email_template" ? null : ask.letterhead !== undefined ? ask.letterhead : letterheadFor(defaults, versions, "", ask.docType);
  const content: TemplateContent = { title: answer.title, variables, blocks, ...(lh ? { letterhead: lh } : {}),
    ...(ask.kind === "email_template" ? { email: { subject: answer.subject ?? answer.title, html: answer.sections.filter((s) => s.type === "text").map((s) => s.html ?? "").join("") } } : {}) };
  await studio("checkout", { item: made.item });
  await studio("save", { item: made.item, content });
  const uncovered = matrix.rows.filter((r) => answer.uncovered.includes(r.requirement)).map((r) => r.title);
  const notes: DraftNotes = { sections: blocks.length, missing: answer.missing, flags: answer.flags, questions: answer.questions, uncovered, prompt: answer.prompt };
  await compliance("ai_draft_log", { item: made.item, purpose: ask.purpose, sections: notes.sections, missing: notes.missing, flags: notes.flags, uncovered, questions: notes.questions });
  return { item: made.item, notes };
}
