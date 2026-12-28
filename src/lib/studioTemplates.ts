// DOCUMENT-STUDIO stages 2 and 3 (owner 2026-12-25: "Complete Stage 2 and Stage 3"): templates assembled from exact component versions,
// with their own (local) variables; preview, generation of issued documents (exact versions, values, stored file) and the workflow
// connection that publishes a template into the Application for Enrolment. The server checks the same rules again
// (public.studio_template_check, public.studio_docs; migration 20261226250000).
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): template assembly, variables, preview and issued documents; no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import { defaultOf, loadStudio, numberOf, pictureUrl, studio, studioRel, versionInUse, type ChangePlan, type StudioContent, type Ref, type StudioDefault, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import {
  SOURCE_LABEL, TOKEN, WORKFLOWS, applicationFormParts, assemble, esc, partsUsed, policyDocument, printedFrame, resolveValues, splitApplicationForm, versionOf, withDocumentFormat, withPageNumbers,
  type DataSource, type DocumentFormat, type TemplateContent,
} from "./studioAssembly";
export * from "./studioAssembly";

let catalogue: Promise<DataSource[]> | null = null;
/** The data catalogue (fields a variable can be mapped to). */
export const loadCatalogue = () => (catalogue ??= (async () => {
  const { data, error } = await supabase.from("studio_data_sources").select("key, grp, label, type, description, sample, workflow").eq("active", true).order("grp").order("label");
  if (error) { catalogue = null; throw new Error(error.message); }
  return (data ?? []) as DataSource[];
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
  const doc = policyDocument(version, item.name, versions, cat);
  const given = { ...doc.given, ...Object.fromEntries((doc.content.variables ?? []).flatMap((v) => (v.source.field && org[v.source.field] ? [[v.key, org[v.source.field]]] : []))), ...Object.fromEntries(Object.entries(typed).filter(([, x]) => x !== "")) };
  const { values, missing } = resolveValues(doc.content, given, { versionNumber: numberOf(version) });
  return { ...doc, values, missing, ask: (doc.content.variables ?? []).filter((v) => !(v.key in given) || v.key in typed) };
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
export interface Connection { id: string; workflow: string; item_id: string; policy: "latest" | "pinned"; pinned_version: string | null; applied_version: string | null; applied_at: string | null; applied_target: { template?: string; version?: number; name?: string } | null; active: boolean; created_at: string; ended_at: string | null; ended_note: string | null }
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
/** Publishes the connected version into the workflow (the application form gets a new version; earlier applications keep theirs). */
export async function applyConnection(con: Connection, items: StudioItem[], versions: StudioVersion[]) {
  const v = connectionTarget(con, versions);
  if (!v) throw new Error("The connected template has no published version in effect yet.");
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const name = items.find((i) => i.id === con.item_id)?.name ?? "Document";
  const parts = await assembleForApplicationForm(v.content as TemplateContent, versions, (v.content as TemplateContent).title || name, con.workflow);
  return studioDocs<{ template: string; template_version: number }>("apply", { connection: con.id, version: v.id, ...parts });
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

// ------------------------------------------------------------------------------------------------ the existing Application for Enrolment, brought in
/** The default Application form (Documents & Signatures) as Studio components (published as they are live today) and a template draft
 *  whose variables are the application form's own fields. Nothing in the existing workflow changes until the template is connected. */
export async function importApplicationForm(): Promise<{ template: string }> {
  const { data, error } = await supabase.rpc("signing_admin", { p_action: "list", p_id: null, p_data: {} });
  if (error) throw new Error(error.message);
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const tpl = ((data as { templates?: Array<Record<string, unknown>> })?.templates ?? []).find((t) => t.category === "application_form" && t.is_default && t.status === "active");
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  if (!tpl) throw new Error("There is no default Application form in Documents & Signatures to bring in.");
  const split = splitApplicationForm(tpl, await loadCatalogue());
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const base = `${String(tpl.name ?? "Application for Enrolment")}`;
  const made: Record<string, Ref> = {};
  const publish = async (kind: StudioKind, name: string, html: string) => {
    const r = await studio<{ item: string; version: string }>("create", { kind, name, description: `Brought in from ${base} version ${String(tpl.version)} (Documents & Signatures).`, content: { html }, note: "Brought in from Documents & Signatures" });
    await studio("submit", { item: r.item, note: "Brought in as it is live today" });
    // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
    const p = await studio<{ version: string }>("approve", { item: r.item, class: "minor", note: `The live ${base} version ${String(tpl.version)}` });
    return { item: r.item, version: p.version };
  };
  const { header, later, footer, body } = split;
  if (header.trim()) made.header = await publish("header", `${base}: header`, header);
  if (later.trim()) made.header_later = await publish("header", `${base}: header of later pages`, later);
  if (footer.trim()) made.footer = await publish("footer", `${base}: footer`, footer);
  made.body = await publish("body", `${base}: body`, body);
  const content: TemplateContent = {
    title: String(tpl.title ?? base),
    overrides: { ...(made.header ? { header: made.header } : { header: { removed: true } }), ...(made.footer ? { footer: made.footer } : { footer: { removed: true } }), ...(made.header_later ? { header_later: made.header_later } : {}), logo: { removed: true } },
    blocks: [{ type: "part", part: made.body, label: "Application form body" }],
    variables: split.variables,
  };
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  const t = await studio<{ item: string }>("create", { kind: "document_template", name: base, description: "The Application for Enrolment, assembled in Document Studio. Connect it under Workflow connections.", content });
  return { template: t.item };
}

// rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): bringing a workflow's live document into Studio (fixed rules STUDIO-WORKFLOWS); no configurable value.
/**
 * STUDIO-WORKFLOWS: a workflow's default document (Letter of Offer, a student letter) brought into Studio as it is live today: its header,
 * footer and body become published components and a document draft with every field mapped to the record. Nothing in the workflow
 * changes until the document is approved and connected. Repeating and conditional markers ({{#each}} / {{#if}}) are kept as written.
 */
export async function importWorkflowTemplate(workflow: string): Promise<{ template: string }> {
  if (workflow === "application_form") return importApplicationForm();
  const label = WORKFLOWS.find((w) => w.id === workflow)?.label ?? workflow;
  const { data, error } = await supabase.rpc("signing_admin", { p_action: "list", p_id: null, p_data: {} });
  if (error) throw new Error(error.message);
  // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  const live = ((data as { templates?: Array<Record<string, unknown>> })?.templates ?? []).filter((t) => t.category === workflow && t.status === "active");
  // the workflow's document: its default, or its only active one
  // rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): Document Studio screens for the six finishing items (fixed rules STUDIO-FINISH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  const tpl = live.find((t) => t.is_default) ?? (live.length === 1 ? live[0] : undefined);
  // rule-policy: technical studio-finish 2026-12-26 owner (STUDIO-FINISH): Document Studio screens for the six finishing items (fixed rules STUDIO-FINISH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  if (!tpl) throw new Error(live.length > 1 ? `There are ${live.length} ${label} documents and none is the default: make one the default in Documents & Signatures first.` : `There is no ${label} in Documents & Signatures to bring in.`);
  if (!String(tpl.body_html ?? "").trim()) throw new Error(`The ${label} has no formatted body to bring in.`);
  const split = splitApplicationForm(tpl, await loadCatalogue());
  const base = String(tpl.name ?? label);
  const publish = async (kind: StudioKind, name: string, html: string) => {
    const r = await studio<{ item: string }>("create", { kind, name, description: `Brought in from ${base} version ${String(tpl.version)} (Documents & Signatures).`, content: { html }, note: "Brought in from Documents & Signatures" });
    await studio("submit", { item: r.item, note: "Brought in as it is live today" });
    // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
    const p = await studio<{ version: string }>("approve", { item: r.item, class: "minor", note: `The live ${base} version ${String(tpl.version)}` });
    return { item: r.item, version: p.version };
  };
  const made: Record<string, Ref> = {};
  if (split.header.trim()) made.header = await publish("header", `${base}: header`, split.header);
  if (split.later.trim()) made.header_later = await publish("header", `${base}: header of later pages`, split.later);
  if (split.footer.trim()) made.footer = await publish("footer", `${base}: footer`, split.footer);
  made.body = await publish("body", `${base}: body`, split.body);
  const content: TemplateContent = {
    title: String(tpl.title ?? base),
    overrides: { ...(made.header ? { header: made.header } : { header: { removed: true } }), ...(made.footer ? { footer: made.footer } : { footer: { removed: true } }), ...(made.header_later ? { header_later: made.header_later } : {}), logo: { removed: true } },
    blocks: [{ type: "part", part: made.body, label: `${label} body` }],
    variables: split.variables,
  };
  // rule-policy: technical studio-workflows 2026-12-26 owner (STUDIO-WORKFLOWS): Document Studio screens for workflows, the page check and the wizard (fixed rules STUDIO-WORKFLOWS, REGULATORY-WATCH, WIZARD-FRAMEWORK); display and steps the server enforces, no configurable value.
  const t = await studio<{ item: string }>("create", { kind: "document_template", name: base, description: `The ${label}, brought into Document Studio as it is live today. Approve it, then connect it under Connected automations.`, content });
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
    catch (e) { out.push(`The ${WORKFLOWS.find((w) => w.id === con.workflow)?.label ?? con.workflow} was not updated: ${e instanceof Error ? e.message : "it did not work"}. Open Workflow connections to try again.`); }
  }
  return out.join(" ");
}


