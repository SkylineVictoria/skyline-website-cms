// DOCUMENT-STUDIO stages 2 and 3 (owner 2026-12-25: "Complete Stage 2 and Stage 3"): templates assembled from exact component versions,
// with their own (local) variables; preview, generation of issued documents (exact versions, values, stored file) and the workflow
// connection that publishes a template into the Application for Enrolment. The server checks the same rules again
// (public.studio_template_check, public.studio_docs; migration 20261226250000).
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template assembly, variables, preview and issued documents; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import { defaultOf, loadStudio, numberOf, pictureUrl, studio, studioRel, versionInUse, type ChangePlan, type StudioContent, type Ref, type StudioDefault, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import {
  SOURCE_LABEL, TOKEN, WORKFLOWS, applicationFormParts, assemble, esc, isFillInForm, isQuestionForm, partsUsed, policyDocument, printedFrame, resolveValues, splitApplicationForm, versionOf, withDocumentFormat, withPageNumbers,
  type DataSource, type DocumentFormat, type TemplateContent,
} from "./studioAssembly";
import { EMPTY_FORM, readForm, type FormDelta } from "../../supabase/functions/_shared/document-form";
export * from "./studioAssembly";

let catalogue: Promise<DataSource[]> | null = null;
/** The data catalogue (fields a variable can be mapped to). */
export const loadCatalogue = () => (catalogue ??= (async () => {
  let { data, error } = await supabase.from("studio_data_sources").select("key, grp, label, type, description, sample, workflow").eq("active", true).order("grp").order("label");
  // read again a few times while the session is starting
  for (let i = 0; !error && !data?.length && i < 3; i++) {
    await new Promise((r) => setTimeout(r, 800));
    ({ data, error } = await supabase.from("studio_data_sources").select("key, grp, label, type, description, sample, workflow").eq("active", true).order("grp").order("label"));
  }
  if (error) { catalogue = null; throw new Error(error.message); }
  /* STUDIO-CATALOGUE-EMPTY (owner 2026-12-29, sixteen "pick the field it comes from" warnings on Application for Enrolment): an empty
     answer means the catalogue was read before the admin session was ready (its access rule returns no rows, no error). It is never kept:
     the next screen reads it again instead of reporting every record variable as unmapped for the rest of the session. */
  if (!data?.length) { catalogue = null; throw new Error("The list of data fields could not be read: only an Admin can see it."); }
  return data as DataSource[];
})());


const dataUrl = async (url: string): Promise<string | null> => {
  const blob = await (await fetch(url)).blob();
  const bitmap = await createImageBitmap(blob);
  const canvas = document.createElement("canvas"); canvas.width = bitmap.width; canvas.height = bitmap.height;
  canvas.getContext("2d")!.drawImage(bitmap, 0, 0);
  return canvas.toDataURL("image/png");
};
/** A stored picture as a PNG data URL (what the PDF and the application form can print). */
const stored = async (f: { path: string }): Promise<string | null> => dataUrl(await pictureUrl(f.path));

/** A PDF of the template with these values (preview or issue). */
export async function renderPdf(c: TemplateContent, versions: StudioVersion[], vals: Record<string, string>, title: string, pageNumbers = false): Promise<Uint8Array> {
  const frame = await printedFrame(c, versions, assemble(c, versions, vals), stored);
  const { buildDocumentPdf } = await import("../../supabase/functions/_shared/document-pdf");
  const r = await buildDocumentPdf({
    title, ...frame, ...(pageNumbers ? { footer: withPageNumbers(frame.footer, frame.header, versionOf(versions, c.letterhead)?.content) } : {}),
    values: {}, brackets: false, images: {},
    curly: (k) => (k === "page.number" ? { kind: "page" } : k === "page.total" ? { kind: "total" } : { kind: "value", text: "" }),
  });
  return r.bytes;
}


// ------------------------------------------------------------------------------------------------ a policy by itself (STUDIO-ONE-ENGINE)
/** One exact policy version as it prints: the details it still needs, and its document. */
export async function policyPrint(item: StudioItem, version: StudioVersion, versions: StudioVersion[], typed: Record<string, string> = {}) {
  const [cat, org] = await Promise.all([loadCatalogue(), organisationValues()]);
  const doc = withoutPeople(policyDocument(version, item.name, versions, cat));
  const given = { ...doc.given, ...Object.fromEntries((doc.content.variables ?? []).flatMap((v) => (v.source.field && org[v.source.field] ? [[v.key, org[v.source.field]]] : []))), ...Object.fromEntries(Object.entries(typed).filter(([, x]) => x !== "")) };
  const { values, missing } = resolveValues(doc.content, given, { versionNumber: numberOf(version) });
  return { ...doc, values, missing, ask: (doc.content.variables ?? []).filter((v) => !(v.key in given) || v.key in typed) };
}
// POLICY-DOWNLOAD (owner 2026-12-29: "dont put author and approval here"): a policy's version table shows the version and its date only;
// an Author / Approval column (and its details) is left out when the policy is shown or printed. Who wrote and approved it stays in its history.
// rule-policy: technical policy-download 2026-12-29 owner (POLICY-DOWNLOAD): the printed policy leaves out author and approver; display only.
const PEOPLE = /author|approv|prepared|signed/i;
function withoutPeople<T extends { content: { blocks?: unknown[]; variables?: Array<{ key: string; label: string }> } }>(doc: T): T {
  const strip = (html: string) => {
    if (!PEOPLE.test(html) || typeof DOMParser === "undefined") return html;
    const d = new DOMParser().parseFromString(`<div>${html}</div>`, "text/html");
    for (const t of Array.from(d.querySelectorAll("table"))) {
      const rows = Array.from(t.querySelectorAll("tr")); const head = rows[0] ? Array.from(rows[0].children) : [];
      const drop = head.flatMap((c, i) => (PEOPLE.test(c.textContent ?? "") ? [i] : [])).reverse();
      if (drop.length && drop.length < head.length) for (const r of rows) for (const i of drop) r.children[i]?.remove();
    }
    return d.body.firstElementChild?.innerHTML ?? html;
  };
  const blocks = (doc.content.blocks ?? []).map((b) => (b && typeof b === "object" && "html" in b && typeof (b as { html: unknown }).html === "string" ? { ...(b as object), html: strip((b as { html: string }).html) } : b));
  const variables = (doc.content.variables ?? []).filter((v) => !PEOPLE.test(`${v.key} ${v.label}`));
  return { ...doc, content: { ...doc.content, blocks, variables } };
}
/** The PDF of one exact policy version, current or earlier, on the letterhead linked in that version. */
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export async function policyPdf(item: StudioItem, version: StudioVersion, versions: StudioVersion[], typed: Record<string, string> = {}): Promise<Uint8Array> {
  const p = await policyPrint(item, version, versions, typed);
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (p.letterheadMissing) throw new Error(`Version ${numberOf(version)} was saved without a letterhead, so it cannot be printed as it was. Edit the policy and publish it: the new version takes the approved letterhead.`);
  if (p.missing.length) throw new Error(`Fill in first: ${p.missing.join(", ")}.`);
  return renderPdf(p.content, versions, p.values, item.name, true);
}
let organisation: Promise<Record<string, string>> | null = null;
/** The organisation's own details (public ones), as the catalogue names them. */
export const organisationValues = () => (organisation ??= studioDocs<Record<string, string>>("organisation_values", {}).catch((e) => { organisation = null; throw e; }));

// ------------------------------------------------------------------------------------------------ the Application form workflow
/** The template in the application form's own names, with its logo as a picture at the top of the header. */
export async function assembleForApplicationForm(c: TemplateContent, versions: StudioVersion[], title: string, workflow = "application_form") {
  const parts = applicationFormParts(c, versions, title, workflow);
  const frame = await printedFrame(c, versions, { header: parts.header_html, headerLater: parts.header_later_html, footer: parts.footer_html, body: parts.body_html }, stored);
  return { ...parts, header_html: frame.header ?? "", header_later_html: frame.headerLater ?? "", footer_html: frame.footer ?? "" };
}

// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export interface Connection { id: string; workflow: string; item_id: string; policy: "latest" | "pinned"; pinned_version: string | null; applied_version: string | null; applied_at: string | null; applied_target: { template?: string; version?: number; name?: string } | null; /** why the last attempt to put a version in use failed */ last_error?: string | null; last_error_at?: string | null; active: boolean; created_at: string; ended_at: string | null; ended_note: string | null }
export async function loadConnections(): Promise<Connection[]> {
  const { data, error } = await supabase.from("studio_connections").select("*").order("created_at", { ascending: false });
  if (error) throw new Error(error.message);
  return (data ?? []) as Connection[];
}
export const studioDocs = async <T = Record<string, unknown>>(action: string, args: Record<string, unknown>): Promise<T> => {
  const { data, error } = await supabase.rpc("studio_docs", { p_action: action, p_args: args });
  if (error) throw new Error(error.message);
  return data as T;
};
/** The version a connection uses now (pinned, or the latest published in effect). */
export function connectionTarget(con: Connection, versions: StudioVersion[]): StudioVersion | null {
  if (con.pinned_version) return versions.find((v) => v.id === con.pinned_version) ?? null;
  const now = Date.now();
  return versions.filter((v) => v.item_id === con.item_id && v.state === "published" && Date.parse(v.effective_from ?? "") <= now)
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    .filter((v) => v.major < 1000).sort((a, z) => z.major - a.major || z.minor - a.minor || z.patch - a.patch || z.revision - a.revision)[0] ?? null;
}
/** Whether a live document is the one a workflow uses: an agent form or the staff form by its own key, every other by its category. */
// rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
export const ofWorkflow = (t: { category?: unknown; system_key?: unknown }, workflow: string) => (isQuestionForm(workflow) ? t.system_key === workflow : t.category === workflow && !isQuestionForm(String(t.system_key ?? "")));
/* Publishes the connected version into the workflow (the application form gets a new version; earlier applications keep theirs). */
async function putInUse(con: Connection, items: StudioItem[], versions: StudioVersion[]) {
  const v = connectionTarget(con, versions);
  if (!v) throw new Error("The connected template has no published version in effect yet.");
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const name = items.find((i) => i.id === con.item_id)?.name ?? "Document";
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  if (isQuestionForm(con.workflow)) {
    const { liveTemplate } = await import("./studioForms"), { withPrinted } = await import("./agentFormSpots");
    const live = await liveTemplate(con.workflow);
    const form = live && live.kind === "pdf" ? await withPrinted(live, (v.content as TemplateContent).form ?? EMPTY_FORM) as FormDelta & { printed?: unknown } : null;
    return studioDocs<{ template: string; template_version: number; already?: boolean; same?: boolean }>("apply", { connection: con.id, version: v.id, ...(form?.printed ? { printed: form.printed } : {}) });
  }
  const parts = await assembleForApplicationForm(v.content as TemplateContent, versions, (v.content as TemplateContent).title || name, con.workflow);
  return studioDocs<{ template: string; template_version: number; already?: boolean; same?: boolean }>("apply", { connection: con.id, version: v.id, ...parts });
}
/** Puts the connected version in use. A failure leaves the live form as it is; the reason is kept on the connection, and trying again is safe. */
export async function applyConnection(con: Connection, items: StudioItem[], versions: StudioVersion[]) {
  try { return await putInUse(con, items, versions); }
  catch (e) {
    // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
    await studioDocs("apply_failed", { connection: con.id, version: connectionTarget(con, versions)?.id, note: e instanceof Error ? e.message : "It did not work." }).catch(() => undefined);
    throw e;
  }
}

// ------------------------------------------------------------------------------------------------ issued documents
export interface Issued { id: string; item_id: string; version_id: string; workflow: string | null; subject_kind: string; subject_id: string | null; subject_label: string; title: string; values: Record<string, string>; parts: ReturnType<typeof partsUsed>; file_path: string; file_sha256: string; file_size: number; mime: string; reissue_of: string | null; note: string; issued_by: string | null; issued_at: string }
export async function loadIssued(): Promise<Issued[]> {
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const { data, error } = await supabase.from("studio_issued").select("*").order("issued_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as Issued[];
}
export async function issuedUrl(path: string): Promise<string> {
  const { data, error } = await supabase.storage.from("studio-issued").createSignedUrl(path, 300);
  if (error || !data) throw new Error(error?.message ?? "The file could not be opened.");
  return data.signedUrl;
}
const sha256 = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes))].map((b) => b.toString(16).padStart(2, "0")).join("");

/** Makes the document from a published version, stores the file and records it (with the exact versions and values). */
export async function issueDocument(input: {
  item: StudioItem; version: StudioVersion; items: StudioItem[]; versions: StudioVersion[]; given: Record<string, string>;
  subject: { kind: "application" | "staff" | "manual"; id?: string; label: string }; reissueOf?: string; note?: string; workflow?: string;
  /** The same request id again returns the document already made (a double click never makes two). */
  requestId?: string;
}): Promise<Issued> {
  const c = input.version.content as TemplateContent;
  // STUDIO-LANGUAGE: the language profile that applies to this document (its type's default, else the organisation's) sets how dates and money print
  const lang = await languageFor(input.item, input.items, input.versions);
  return withDocumentFormat(lang?.format, () => issueWith(input, c, lang));
}
// rule-policy: technical studio-language 2026-12-26 owner (STUDIO-LANGUAGE): dates and money print as the document's language profile says (fixed rules STUDIO-LANGUAGE); no configurable value.
/** The published language profile in force for a document: the default for its document type, else its department, else the organisation. */
export async function languageFor(item: StudioItem, items: StudioItem[], versions: StudioVersion[]): Promise<{ format: Partial<DocumentFormat>; part: { role: string; item: string; version: string; name: string; number: string } } | null> {
  // rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): Document Studio wizards, markers and formats (fixed rules STUDIO-HELPERS, STUDIO-LANGUAGE, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  const { data } = await supabase.from("studio_defaults").select("level, scope, slot, item_id").eq("slot", "language_profile");
  // rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): Document Studio wizards, markers and formats (fixed rules STUDIO-HELPERS, STUDIO-LANGUAGE, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  const id = defaultOf((data ?? []) as StudioDefault[], "language_profile", item.department ?? "", item.doc_type ?? "");
  // rule-policy: technical studio-helpers 2026-12-26 owner (STUDIO-HELPERS): Document Studio wizards, markers and formats (fixed rules STUDIO-HELPERS, STUDIO-LANGUAGE, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  const v = id ? versionInUse(versions, id) : undefined;
  if (!id || !v) return null;
  const k = v.content as { language?: unknown; date_format?: string; currency?: string };
  return { format: { language: typeof k.language === "string" ? k.language : undefined, date_format: k.date_format, currency: k.currency }, part: { role: "language", item: id, version: v.id, name: items.find((i) => i.id === id)?.name ?? "Language", number: numberOf(v) } };
}
async function issueWith(input: Parameters<typeof issueDocument>[0], c: TemplateContent, lang: Awaited<ReturnType<typeof languageFor>>): Promise<Issued> {
  // STUDIO-REMAINING: the server makes the document (values from the record, built and stored there). Only the application form's own
  // printed copy is still built here, because it uses the application form renderer.
  if (!(input.workflow === "application_form" && input.subject.kind === "application" && input.subject.id)) {
    const { signingAction } = await import("@/lib/signingApi");
    return signingAction<Issued>({ action: "studio_issue", item: input.item.id, version: input.version.id, subject_kind: input.subject.kind, subject_id: input.subject.id ?? null, subject_label: input.subject.label,
      given: input.given, request_id: input.requestId ?? crypto.randomUUID(), reissue_of: input.reissueOf ?? null, note: input.note ?? "" });
  }
  const { values, missing } = resolveValues(c, input.given, { versionNumber: numberOf(input.version), documentNumber: `DOC-${Date.now().toString(36).toUpperCase()}` });
  if (missing.length) throw new Error(`Fill in first: ${missing.join(", ")}.`);
  const title = c.title || input.item.name;
  let bytes: Uint8Array; let mime = "application/pdf"; let ext = "pdf";
  if (input.item.kind === "email_template") {
    const fillText = (s: string) => assemble({ ...c, blocks: [{ type: "text", html: s }] }, input.versions, values).body;
    const html = `<!doctype html><html><head><meta charset="utf-8"><title>${esc(fillText(c.email?.subject ?? ""))}</title></head><body><p><strong>Subject: ${fillText(c.email?.subject ?? "")}</strong></p>${fillText(c.email?.html ?? "")}</body></html>`;
    bytes = new TextEncoder().encode(html); mime = "text/html"; ext = "html";
  } else if (input.workflow === "application_form" && input.subject.kind === "application" && input.subject.id) {
    const { previewApplicationForm } = await import("@/pages/agency/lib/applicationPdf");
    const parts = await assembleForApplicationForm(c, input.versions, title);
    bytes = await previewApplicationForm({ title: parts.title, header_html: parts.header_html, header_later_html: parts.header_later_html || null, body_html: parts.body_html, footer_html: parts.footer_html }, input.subject.id);
  } else bytes = await renderPdf(c, input.versions, values, title);
  const { prefix } = await studio<{ prefix: string }>("upload_prefix");
  const path = `${prefix}/${input.item.id}/${crypto.randomUUID()}.${ext}`;
  const up = await supabase.storage.from("studio-issued").upload(path, new Blob([bytes.slice().buffer as ArrayBuffer], { type: mime }), { contentType: mime, upsert: false });
  if (up.error) throw new Error(up.error.message);
  return studioDocs<Issued>("issue", {
    version: input.version.id, values, parts: [...partsUsed(c, input.versions, input.items), ...(lang ? [lang.part] : [])], file_path: path, sha256: await sha256(bytes), size: bytes.length, mime,
    title, subject_kind: input.subject.kind, subject_id: input.subject.id ?? null, subject_label: input.subject.label, reissue_of: input.reissueOf ?? null, note: input.note ?? "", workflow: input.workflow ?? null,
  });
}

// ------------------------------------------------------------------------------------------------ a live form or document, brought in
/**
 * STUDIO-WORKFLOWS, STUDIO-FORMS: a workflow's default document (the application form, Letter of Offer, a student letter) brought into Studio as it
 * is live today: its header, footer and body as published components, every field mapped to the record, and its questions. Nothing in the workflow
 * changes until it is approved and connected. Brought in again, it opens the one already here; a part with the same wording is used again.
 * Repeating and conditional markers ({{#each}} / {{#if}}) are kept as written.
 */
/** FORM-LETTERHEAD: the default letterhead, at its version in use, followed by what uses it (undefined: no default letterhead). */
export function defaultLetterheadRef(items: StudioItem[], versions: StudioVersion[]): Ref | undefined {
  // rule-policy: technical form-policies 2026-12-29 owner (FORM-POLICIES): Document Studio form screens (questions, policies, letterhead, publishing); display only, the server checks each step.
  const it = items.find((i) => i.kind === "letterhead" && i.is_default && i.status === "active");
  const v = it ? versionInUse(versions, it.id) : undefined;
  return it && v ? { item: it.id, version: v.id, mode: "follow" } : undefined;
}

export async function importWorkflowTemplate(workflow: string): Promise<{ template: string; existing?: boolean }> {
  const label = WORKFLOWS.find((w) => w.id === workflow)?.label ?? workflow;
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const isForm = workflow === "application_form";
  const [{ items, versions }, cons] = await Promise.all([loadStudio(), loadConnections()]);
  const latestOf = (id: string) => versions.filter((v) => v.item_id === id).sort((a, z) => z.created_at.localeCompare(a.created_at))[0];
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const here = cons.find((c) => c.active && c.workflow === workflow)?.item_id ?? items.find((i) => i.status === "active" && (i.kind === "form_template" || i.kind === "document_template") && ((i.working_content ?? latestOf(i.id)?.content) as TemplateContent | undefined)?.form_kind === workflow)?.id;
  if (here) return { template: here, existing: true };
  const { data, error } = await supabase.rpc("signing_admin", { p_action: "list", p_id: null, p_data: {} });
  if (error) throw new Error(error.message);
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const live = ((data as { templates?: Array<Record<string, unknown>> })?.templates ?? []).filter((t) => ofWorkflow(t, workflow) && t.status === "active");
  // the workflow's document: its default, or its only active one
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const tpl = live.find((t) => t.is_default) ?? (live.length === 1 ? live[0] : undefined);
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  if (!tpl) throw new Error(live.length > 1 ? `There are ${live.length} ${label} documents and none is the default: make one the default in Documents & Signatures first.` : `There is no ${label} in Documents & Signatures to bring in.`);
  // names are unique per kind and a retired copy keeps its name: the next one is "Name (2)", "Name (3)"
  const freeName = (own: string, kind: StudioKind) => {
    // rule-policy: technical studio-unique-versions 2026-12-29 owner (STUDIO-UNIQUE-VERSIONS): picks a free name; the server enforces that names are unique, no configurable value.
    const taken = new Set(items.filter((i) => i.kind === kind).map((i) => i.name.trim().toLowerCase()));
    let name = own;
    for (let n = 2; taken.has(name.trim().toLowerCase()); n += 1) name = `${own} (${n})`;
    return name;
  };
  // rule-policy: technical studio-forms-rest 2026-12-28 owner (STUDIO-FORMS-REST): the forms managed in Document Studio by their questions (fixed rules STUDIO-FORMS-REST); no configurable value.
  if (isQuestionForm(workflow)) {
    const base = freeName(String(tpl.name ?? label), "form_template");
    const t = await studio<{ item: string }>("create", { kind: "form_template", name: base, description: `The questions of the ${label}, brought into Document Studio as they are live today (its version ${String(tpl.version)}). Publish it, then connect it under Connections.`,
      content: { title: String(tpl.title ?? base), form: readForm(tpl.form) ?? EMPTY_FORM, form_kind: workflow, blocks: [], variables: [] } });
    await studioRel("set_scope", { item: t.item, doc_type: label });
    return { template: t.item };
  }
  if (!String(tpl.body_html ?? "").trim()) throw new Error(`The ${label} has no formatted body to bring in.`);
  const base = String(tpl.name ?? label);
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const before = items.find((i) => i.status === "active" && (i.kind === "form_template" || i.kind === "document_template") && i.name.replace(/ \(\d+\)$/, "") === base.replace(/ \(\d+\)$/, "") && /brought into|assembled in Document Studio/i.test(i.description ?? ""));
  if (before) return { template: before.id, existing: true };
  const split = splitApplicationForm(tpl, await loadCatalogue());
  const publish = async (kind: StudioKind, name: string, html: string): Promise<Ref> => {
    // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
    const had = items.filter((i) => i.kind === kind && (i.name === name || i.name.replace(/ \(\d+\)$/, "") === name) && i.status === "active").map((i) => ({ item: i.id, v: versionInUse(versions, i.id) })).find((x) => (x.v?.content as { html?: string } | undefined)?.html === html);
    if (had?.v) return { item: had.item, version: had.v.id };
    const r = await studio<{ item: string }>("create", { kind, name: freeName(name, kind), description: `Brought in from ${base} version ${String(tpl.version)} (Documents & Signatures).`, content: { html }, note: "Brought in from Documents & Signatures" });
    await studio("submit", { item: r.item, note: "Brought in as it is live today" });
    // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
    const p = await studio<{ version: string }>("approve", { item: r.item, class: "minor", note: `The live ${base} version ${String(tpl.version)}` });
    return { item: r.item, version: p.version };
  };
  // FORM-LETTERHEAD (owner 2026-12-29: "inherit letterhead which is default"): with a default letterhead, the brought-in form prints on it;
  // its own header and footer are kept only when the college has no default letterhead yet.
  // rule-policy: technical form-letterhead 2026-12-29 owner (FORM-LETTERHEAD): a form or letter brought into Studio prints on the default letterhead; display and steps the server checks.
  const lh = defaultLetterheadRef(items, versions);
  const made: Record<string, Ref> = {};
  if (!lh && split.header.trim()) made.header = await publish("header", `${base}: header`, split.header);
  if (!lh && split.later.trim()) made.header_later = await publish("header", `${base}: header of later pages`, split.later);
  if (!lh && split.footer.trim()) made.footer = await publish("footer", `${base}: footer`, split.footer);
  made.body = await publish("body", `${base}: body`, split.body);
  const content: TemplateContent = {
    title: String(tpl.title ?? base),
    // an empty form is Skyline's own questions, unchanged; the letters without questions have none to manage
    ...(isForm || tpl.form ? { form: readForm(tpl.form) ?? EMPTY_FORM, form_kind: workflow } : {}),
    ...(lh ? { letterhead: lh } : {}),
    overrides: lh ? {} : { ...(made.header ? { header: made.header } : { header: { removed: true } }), ...(made.footer ? { footer: made.footer } : { footer: { removed: true } }), ...(made.header_later ? { header_later: made.header_later } : {}), logo: { removed: true } },
    blocks: [{ type: "part", part: made.body, label: `${label} body` }],
    variables: split.variables,
  };
  // rule-policy: technical studio-forms 2026-12-28 owner (STUDIO-FORMS): a connected form is managed in Document Studio: its questions, PDF, policies and versions together (fixed rules STUDIO-FORMS); no configurable value.
  const t = await studio<{ item: string }>("create", { kind: isForm ? "form_template" : "document_template", name: freeName(base, isForm ? "form_template" : "document_template"), description: `The ${label}, brought into Document Studio as it is live today (its version ${String(tpl.version)}). Approve it, then connect it under Workflow connections.`, content });
  await studioRel("set_scope", { item: t.item, doc_type: label });
  return { template: t.item };
}

// ------------------------------------------------------------------------------------------------ STUDIO-ONE-ENGINE: one way to change what others use
/** The ones in the way of a change, by name, or "" when it can go ahead. */
export const inTheWay = (plan: ChangePlan | null | undefined) => (plan?.items ?? []).filter((x) => x.blocked).map((x) => `${x.name} (${x.blocked})`).join("; ");
/** Approves a change set: every item in it gets its new version, or none does. Workflows that follow the version in use move with it. */
export async function approveChange(set: string, note: string): Promise<{ made: Array<{ name: string; number: string }>; said: string }> {
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const r = await studioRel<{ made: Array<{ name: string; number: string }>; follow: string[] }>("approve", { set, class: "minor", note });
  const said: string[] = [];
  for (const id of r.follow ?? []) said.push(await followConnections(id));
  return { made: r.made ?? [], said: said.filter(Boolean).join(" ") };
}
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): a component becomes the default together with everything that uses the default, or nothing changes; the server plans, numbers and checks it (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export async function makeDefault(item: string, level: StudioDefault["level"] = "organisation", scope = "", note = "The one in use changed", keep = false) {
  const r = await studioRel<{ set?: string; plan?: ChangePlan; unchanged?: boolean }>("set_default", { item, level, scope, note, ...(keep ? { keep } : {}) });
  if (!r.set) return { made: [], said: "" };
  const blocked = inTheWay(r.plan);
  if (blocked) {
    await studioRel("cancel", { set: r.set });
    throw new Error(`Nothing was changed. Finish these first: ${blocked}.`);
  }
  return approveChange(r.set, note);
}
/** The letterhead a new or unconnected document takes: the approved default for its type, else its department, else the organisation. */
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export function letterheadFor(defaults: StudioDefault[], versions: StudioVersion[], department = "", docType = ""): (Ref & { mode: "inherit" }) | undefined {
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const id = defaultOf(defaults, "letterhead", department, docType);
  const v = versionInUse(versions, id);
  return id && v ? { item: id, version: v.id, mode: "inherit" } : undefined;
}
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): an unconnected record is repaired with a new approved version; the published one is never edited (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export async function connectLetterhead(item: StudioItem, content: StudioContent, defaults: StudioDefault[], versions: StudioVersion[]): Promise<void> {
  const lh = letterheadFor(defaults, versions, item.department ?? "", item.doc_type ?? "");
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (!lh) throw new Error("No letterhead is approved and in use yet. Approve a letterhead and make it the default (Brand, Letterheads), then connect it here.");
  const note = "Put on the letterhead in use";
  await studio("checkout", { item: item.id });
  try {
    // a policy takes it by itself when it is checked in; a form or document holds it in its own settings
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    await studio("checkin", { item: item.id, note, content: item.kind === "policy" ? content : { ...content, letterhead: lh } });
    await studio("submit", { item: item.id, note });
    // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
    await studio("approve", { item: item.id, note });
  } catch (e) { await studio("release", { item: item.id }).catch(() => undefined); throw e; }
}
/** Everything that inherits an item's new version gets its own, together or not at all. */
export async function updateDependents(item: string, note: string): Promise<{ made: Array<{ name: string; number: string }>; said: string; blocked: string; review: string[] }> {
  const plan = await studioRel<ChangePlan>("impact", { item });
  const review = (plan.review ?? []).map((x) => x.name);
  const blocked = inTheWay(plan);
  if (!plan.items.length || blocked) return { made: [], said: "", blocked, review };
  const p = await studioRel<{ set: string }>("prepare", { item, note });
  return { ...await approveChange(p.set, note), blocked: "", review };
}

/** After a publication: every connection that follows the latest version of this template is brought up to date. */
export async function followConnections(itemId: string): Promise<string> {
  const [cons, data] = await Promise.all([loadConnections(), loadStudio()]);
  const out: string[] = [];
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  for (const con of cons.filter((c) => c.active && c.item_id === itemId && c.policy === "latest")) {
    const target = connectionTarget(con, data.versions);
    if (!target || target.id === con.applied_version) continue;
    try { const r = await applyConnection(con, data.items, data.versions); out.push(`The ${WORKFLOWS.find((w) => w.id === con.workflow)?.label ?? con.workflow} now uses ${numberOf(target)} (its version ${r.template_version}).`); }
    catch (e) { out.push(`The ${WORKFLOWS.find((w) => w.id === con.workflow)?.label ?? con.workflow} was not updated: ${e instanceof Error ? e.message : "it did not work"}. Open the form or document and use its Publish & Use tab to try again.`); }
  }
  return out.join(" ");
}


