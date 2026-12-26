// STUDIO-DRAFT (owner 2026-12-26: "Create with Logi"): Logi drafts a whole document for Document Studio from what is already approved.
// It is given: the purpose, who the document is for, the organisation's public details, the language profile, the variables of the
// catalogue, the approved policies and clauses (to link, never to rewrite) and the requirements the Regulatory Register lists for the
// document. It returns sections; this file rebuilds the answer from an allow-list:
//   * a variable is kept only if it is in the catalogue (anything else is reported as missing information, never printed);
//   * an approved policy or clause is linked by its id, never copied or reworded;
//   * a requirement is referred to only by an id it was given: Logi never adds a regulation, a section number or a citation;
//   * sentences that name a law in Logi's own words are flagged for the reviewer.
// No student, staff or signing data is sent. Nothing is saved or published here: the screen makes a working draft for review.
// rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): what Logi may put in a drafted document, rebuilt from an allow-list; no configurable value.
import { sanitizeRichHtml } from "./rich-html.ts";

export interface DraftPart { item: string; version: string; name: string; kind: string; excerpt: string }
export interface DraftRequirement { id: string; clause_ref: string; title: string; source_title: string; obligation: string }
export interface DraftInput {
  kind: "document_template" | "email_template" | "form_template";
  purpose: string; doc_type: string;
  audience: { student_type?: string; cricos?: boolean; under_18?: boolean };
  organisation: { name: string; rto: string; cricos: string };
  language: { language: string; tone: string; date_format: string; terms: Array<{ use: string; avoid?: string }> };
  variables: Array<{ key: string; label: string; type: string }>;
  parts: DraftPart[];
  requirements: DraftRequirement[];
  answers: Array<{ question: string; answer: string }>;
}
export interface DraftSection { heading: string; type: "text" | "part"; html?: string; part?: { item: string; version: string }; requirements: string[]; written_by: "logi" | "approved" }
export interface DraftResult {
  title: string; subject?: string; sections: DraftSection[];
  variables: string[]; missing: string[]; questions: string[]; flags: string[];
  coverage: Array<{ requirement: string; section: string }>; uncovered: string[];
}

const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/\s+/g, " ").trim().slice(0, max) : "");
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const KEY = /^[a-z][a-z0-9_]*(\.[a-z0-9_]+){0,3}$/;
const TOKEN = /\{\{\s*([^{}|]{1,80}?)\s*(\|[^{}]{0,40})?\}\}/g;
// rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): a sentence that names a law or a numbered section in Logi's own words is flagged for the reviewer; no configurable value.
const LAW = /\b(Act\s+(19|20)\d\d|National Code|ESOS|Standards? for RTOs|Outcome Standards?|Compliance Standards?|Australian Consumer Law|Privacy Act|Fair Work|section\s+\d+|s\.\s?\d+|clause\s+\d+(\.\d+)*|Standard\s+\d+(\.\d+)*)\b/i;

/** The request as the server accepts it (lengths capped; ids and keys checked). */
// rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): what the draft request may carry (purpose up to 1500 characters, up to 150 variables, 40 approved parts, 60 requirements); no configurable value.
export function cleanDraftInput(body: Record<string, unknown>): DraftInput {
  const obj = (v: unknown) => (v && typeof v === "object" && !Array.isArray(v) ? v as Record<string, unknown> : {});
  const list = (v: unknown, max: number) => (Array.isArray(v) ? v.slice(0, max).map(obj) : []);
  const a = obj(body.audience), o = obj(body.organisation), l = obj(body.language);
  const kind = body.kind === "email_template" || body.kind === "form_template" ? body.kind : "document_template";
  return {
    kind, purpose: str(body.purpose, 1500), doc_type: str(body.doc_type, 80),
    audience: { ...(a.student_type === "international" || a.student_type === "domestic" ? { student_type: a.student_type } : {}), ...(typeof a.cricos === "boolean" ? { cricos: a.cricos } : {}), ...(typeof a.under_18 === "boolean" ? { under_18: a.under_18 } : {}) },
    organisation: { name: str(o.name, 200), rto: str(o.rto, 20), cricos: str(o.cricos, 20) },
    language: { language: /^[a-z]{2}(-[A-Z]{2})?$/.test(String(l.language ?? "")) ? String(l.language) : "en-AU", tone: str(l.tone, 300), date_format: str(l.date_format, 20),
      terms: list(l.terms, 100).map((t) => ({ use: str(t.use, 80), avoid: str(t.avoid, 80) })).filter((t) => t.use) },
    variables: list(body.variables, 150).map((v) => ({ key: String(v.key ?? "").toLowerCase(), label: str(v.label, 120), type: str(v.type, 20) })).filter((v) => KEY.test(v.key)),
    parts: list(body.parts, 40).map((p) => ({ item: String(p.item ?? ""), version: String(p.version ?? ""), name: str(p.name, 120), kind: str(p.kind, 30), excerpt: str(p.excerpt, 400) })).filter((p) => UUID.test(p.item) && UUID.test(p.version)),
    requirements: list(body.requirements, 60).map((r) => ({ id: String(r.id ?? ""), clause_ref: str(r.clause_ref, 120), title: str(r.title, 300), source_title: str(r.source_title, 300), obligation: r.obligation === "guidance" ? "guidance" : "mandatory" })).filter((r) => UUID.test(r.id)),
    answers: list(body.answers, 10).map((x) => ({ question: str(x.question, 300), answer: str(x.answer, 500) })).filter((x) => x.question && x.answer),
  };
}

export function draftPrompt(i: DraftInput, problems: string[] = []): string {
  const what = i.kind === "email_template" ? "an email" : i.kind === "form_template" ? "a form" : "a document";
  const who = [i.audience.student_type === "international" ? "overseas students" : i.audience.student_type === "domestic" ? "domestic students" : "", i.audience.cricos ? "a CRICOS course" : "", i.audience.under_18 ? "students under 18" : ""].filter(Boolean).join(", ");
  return [
    `You draft ${what} for an Australian registered training organisation. The draft is a proposal for an administrator and a compliance reviewer; it is never sent or published by you.`,
    `Purpose, in the administrator's words: ${i.purpose}`,
    i.doc_type ? `Document type: ${i.doc_type}.` : "",
    who ? `It is for: ${who}.` : "",
    `Organisation (public details): ${[i.organisation.name, i.organisation.rto ? `RTO ${i.organisation.rto}` : "", i.organisation.cricos ? `CRICOS ${i.organisation.cricos}` : ""].filter(Boolean).join("; ") || "not given"}. Never type these into the text: the letterhead prints them.`,
    `Write in ${i.language.language}${i.language.tone ? `, tone: ${i.language.tone}` : ", plain and professional"}.${i.language.terms.length ? ` Preferred words: ${i.language.terms.map((t) => (t.avoid ? `${t.use} (not ${t.avoid})` : t.use)).join("; ")}.` : ""}`,
    ...(i.answers.length ? ["The administrator answered:", ...i.answers.map((a) => `- ${a.question} -> ${a.answer}`)] : []),
    "VARIABLES. Personal and course details are never written out: put a variable where the detail goes, exactly as {{key}}. You may use only these keys:",
    ...i.variables.map((v) => `- {{${v.key}}}: ${v.label} (${v.type})`),
    "If the document needs a detail that has no variable above, do not invent a key and do not write a made-up value: add it to \"missing\".",
    ...(i.parts.length ? ["APPROVED CONTENT. These policies and clauses are already approved. Where one belongs, add a section of type \"part\" with its id. Never copy, shorten or reword them, and do not write your own version of what they cover:",
      ...i.parts.map((p) => `- id ${p.item} | ${p.kind}: ${p.name} | starts: ${p.excerpt}`)] : ["APPROVED CONTENT. No approved policy or clause is available: if the document needs policy wording, say so in \"missing\" instead of writing a policy."]),
    ...(i.requirements.length ? ["REQUIREMENTS. The organisation's Regulatory Register lists these for this document. For each section, list the ids of the requirements it addresses. Aim to address every one; if you cannot, leave it uncovered:",
      ...i.requirements.map((r) => `- id ${r.id} | ${r.obligation} | ${r.title}`)] : ["REQUIREMENTS. The Regulatory Register lists none for this document yet."]),
    "LAW. You do not know the current law. Never name an Act, a standard, a code, a section or a clause number, and never state what the law requires. Refer to requirements only by the ids above.",
    "Sections are in reading order. A \"text\" section has short HTML (p, h2, h3, ul, ol, li, table, thead, tbody, tr, th, td, strong, em, br only). Signature lines go in a last section.",
    "Ask at most three questions, and only for something you cannot draft without.",
    ...(problems.length ? ["Your previous answer was not usable; fix this:", ...problems.map((p) => `- ${p}`)] : []),
    `Answer with one JSON object: {"title": "...", ${i.kind === "email_template" ? '"subject": "...", ' : ""}"sections": [{"heading": "...", "type": "text", "html": "...", "requirements": ["id"]}, {"heading": "...", "type": "part", "part": "id of the approved content", "requirements": ["id"]}], "missing": ["..."], "questions": ["..."]}`,
  ].filter(Boolean).join("\n");
}

/** Rebuilds the model's answer from the allow-list. Returns null when there is no usable section. */
export function readDraft(text: string, i: DraftInput): DraftResult | null {
  let raw: Record<string, unknown>;
  try { raw = JSON.parse(text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "")); } catch { return null; }
  if (!raw || typeof raw !== "object" || !Array.isArray(raw.sections)) return null;
  const keys = new Set(i.variables.map((v) => v.key));
  const parts = new Map(i.parts.map((p) => [p.item, p]));
  const reqs = new Set(i.requirements.map((r) => r.id));
  const used = new Set<string>(); const missing = new Set<string>(); const flags: string[] = [];
  const sections: DraftSection[] = [];
  // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): a draft has at most 40 sections; no configurable value.
  for (const s of (raw.sections as unknown[]).slice(0, 40)) {
    if (!s || typeof s !== "object") continue;
    const x = s as Record<string, unknown>;
    const heading = str(x.heading, 120) || "Section";
    const mine = (Array.isArray(x.requirements) ? x.requirements : []).map(String).filter((id) => reqs.has(id));
    if (x.type === "part") {
      const p = parts.get(String(x.part ?? ""));
      if (p) sections.push({ heading: p.name, type: "part", part: { item: p.item, version: p.version }, requirements: mine, written_by: "approved" });
      else flags.push(`“${heading}” pointed at approved content that is not in your library, so it was left out.`);
      continue;
    }
    let html = sanitizeRichHtml(typeof x.html === "string" ? x.html.slice(0, 20000) : "");
    html = html.replace(TOKEN, (_m, k: string) => {
      const key = k.trim().toLowerCase();
      if (keys.has(key)) { used.add(key); return `{{${key}}}`; }
      missing.add(key.replace(/[._]/g, " "));
      return "__________";
    });
    if (!html.replace(/<[^>]*>/g, "").trim()) continue;
    const plain = html.replace(/<[^>]*>/g, " ");
    const law = plain.match(LAW);
    if (law) flags.push(`“${heading}” names a law or a numbered section (“${law[0]}”) in Logi's own words: check it against the Regulatory Register or remove it.`);
    sections.push({ heading, type: "text", html, requirements: mine, written_by: "logi" });
  }
  if (!sections.length) return null;
  for (const m of (Array.isArray(raw.missing) ? raw.missing : []).slice(0, 20)) { const t = str(m, 200); if (t) missing.add(t); }
  const coverage = sections.flatMap((s) => s.requirements.map((r) => ({ requirement: r, section: s.heading })));
  const covered = new Set(coverage.map((c) => c.requirement));
  return {
    title: str(raw.title, 200) || i.doc_type || "Draft document", ...(i.kind === "email_template" ? { subject: str(raw.subject, 200) } : {}),
    sections, variables: [...used], missing: [...missing],
    questions: (Array.isArray(raw.questions) ? raw.questions : []).map((q) => str(q, 300)).filter(Boolean).slice(0, 3),
    flags, coverage, uncovered: i.requirements.filter((r) => !covered.has(r.id)).map((r) => r.id),
  };
}

/** One draft: asks, rebuilds, up to three tries. */
export async function studioDraft(body: Record<string, unknown>, ask: (prompt: string) => Promise<string>): Promise<DraftResult & { prompt: string }> {
  const input = cleanDraftInput(body);
  // rule-policy: technical studio-draft 2026-12-26 owner (STUDIO-DRAFT): Logi needs the purpose in at least 10 characters; no configurable value.
  if (input.purpose.length < 10) throw new Error("AI writer: say what the document is for (a sentence is enough).");
  const first = draftPrompt(input);
  let problems: string[] = [];
  for (let tries = 1; tries <= 3; tries++) {
    const out = readDraft(await ask(tries === 1 ? first : draftPrompt(input, problems)), input);
    if (out) return { ...out, prompt: first };
    problems = ["The answer was not one JSON object with at least one usable section."];
  }
  throw new Error("AI writer: Logi could not make a usable draft. Please try again, or write the document yourself.");
}
