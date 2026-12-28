// STUDIO-REMAINING (owner 2026-12-26: server-side generation): the server makes a Document Studio document itself. It reads the
// document's version in use with every linked part, takes the values from the record (the same public.studio_values the screens
// use), checks that nothing required is missing, builds the file with the same assembly code as the editor's preview, stores it and
// records it with its exact versions and values. A request id makes it safe to repeat: the same request never makes two documents.
// rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): how the server makes a Studio document (fixed rules STUDIO-REMAINING); no configurable value.
import { assemble, CompositionError, esc, partsUsed, policyDocument, printedFrame, resolveValues, versionOf, withDocumentFormat, withPageNumbers, type DataSource, type TemplateContent } from "./studio-assembly.ts";
import type { StudioItem, StudioVersion } from "./studio-types.ts";

export interface IssuePorts {
  // deno-lint-ignore no-explicit-any
  rpc(name: string, args: Record<string, unknown>): Promise<any>;
  files: { download(bucket: string, path: string): Promise<Uint8Array | null>; upload(bucket: string, path: string, bytes: Uint8Array, type: string): Promise<boolean> };
  uuid(): string;
  /** Builds the PDF (the shared document renderer); injected so the offline tests can stand in for it. */
  pdf(input: { title: string; header: string | null; headerLater: string | null; footer: string | null; body: string }): Promise<Uint8Array>;
}
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const numberOf = (v: Pick<StudioVersion, "major" | "minor" | "patch" | "revision">) => `${v.major}.${v.minor}.${v.patch}.${v.revision}`;
const sha256 = async (bytes: Uint8Array) => [...new Uint8Array(await crypto.subtle.digest("SHA-256", bytes.slice().buffer as ArrayBuffer))].map((b) => b.toString(16).padStart(2, "0")).join("");
const base64 = (bytes: Uint8Array) => { let s = ""; for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode(...bytes.subarray(i, i + 0x8000)); return btoa(s); };

export class IssueError extends Error { constructor(message: string, readonly status = 400) { super(message); } }
/** A document whose linked parts cannot all be put together is refused with the reason, never made with something left out. */
function compose<T>(work: () => T): T { try { return work(); } catch (e) { if (e instanceof CompositionError) throw new IssueError(e.message, 422); throw e; } }

export async function issueStudioDocument(body: Record<string, unknown>, ports: IssuePorts): Promise<Record<string, unknown>> {
  const item = String(body.item ?? "");
  if (!UUID.test(item)) throw new IssueError("Pick the document to make.");
  const kind = body.subject_kind === "application" || body.subject_kind === "staff" ? body.subject_kind : "manual";
  const subjectId = typeof body.subject_id === "string" && UUID.test(body.subject_id) ? body.subject_id : null;
  if (kind !== "manual" && !subjectId) throw new IssueError(kind === "staff" ? "Pick the staff member." : "Pick the application.");
  const request = typeof body.request_id === "string" && UUID.test(body.request_id) ? body.request_id.toLowerCase() : ports.uuid();
  const wanted = typeof body.version === "string" && UUID.test(body.version) ? body.version : null;  // an earlier published version, made as it was
  const pack = await ports.rpc("studio_issue_pack", { p_item: item, ...(wanted ? { p_version: wanted } : {}) }) as {
    organisation?: Record<string, string>; catalogue?: Array<Pick<DataSource, "key" | "label" | "type">>;
    item: StudioItem; version: string; prefix: string; versions: StudioVersion[]; items: Array<{ id: string; name: string; kind: string }>; language: { item: string; version: string } | null; workflow: string | null };
  const version = pack.versions.find((v) => v.id === pack.version);
  if (!version) throw new IssueError("This document has no published version in effect yet.");
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  const policy = pack.item.kind === "policy" ? compose(() => policyDocument(version, pack.item.name, pack.versions, pack.catalogue ?? [])) : null;
  // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
  if (policy?.letterheadMissing) throw new IssueError(`Version ${numberOf(version)} of this policy was saved without a letterhead, so it cannot be printed as it was. Edit the policy and publish it: the new version takes the approved letterhead.`, 422);
  const c = policy?.content ?? version.content as TemplateContent;
  const email = pack.item.kind === "email_template";
  const path = `${pack.prefix}/${pack.item.id}/${request}.${email ? "html" : "pdf"}`;
  // the same request again: the document already made is returned, nothing new is made
  const already = await ports.rpc("studio_issued_find", { p_path: path });
  if (already) return { ...(already as Record<string, unknown>), repeated: true };

  const record = (kind === "manual" ? await ports.rpc("studio_rule_values", {}) : await ports.rpc("studio_values", { p_kind: kind, p_id: subjectId })) as Record<string, string>;
  const typed = (body.given && typeof body.given === "object" ? body.given : {}) as Record<string, unknown>;
  const given: Record<string, string> = { ...(policy?.given ?? {}) };
  for (const v of c.variables ?? []) {
    const own = typed[v.key];
    if (typeof own === "string" && own !== "") given[v.key] = own.slice(0, 20000);
    else if (v.source.kind === "record" && v.source.field && (record?.[v.source.field] ?? pack.organisation?.[v.source.field]) != null) given[v.key] = String(record?.[v.source.field] ?? pack.organisation?.[v.source.field]);
  }
  const lang = pack.language ? pack.versions.find((v) => v.id === pack.language!.version) : undefined;
  const format = lang ? { language: typeof lang.content.language === "string" ? lang.content.language : undefined, date_format: lang.content.date_format, currency: lang.content.currency } : null;
  const title = c.title || pack.item.name;
  const { bytes, values } = await withDocumentFormat(format, async () => {
    const { values, missing } = resolveValues(c, given, { versionNumber: numberOf(version), documentNumber: `DOC-${request.slice(0, 8).toUpperCase()}` });
    // rule-policy: technical studio-remaining 2026-12-26 owner (STUDIO-REMAINING): a document is never made with a required detail missing; no configurable value.
    if (missing.length) throw new IssueError(`These details are missing, so the document was not made: ${missing.join(", ")}.`, 422);
    if (email) {
      const fill = (s: string) => assemble({ ...c, blocks: [{ type: "text", html: s }] }, pack.versions, values).body;
      return { values, bytes: new TextEncoder().encode(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(fill(c.email?.subject ?? ""))}</title></head><body><p><strong>Subject: ${fill(c.email?.subject ?? "")}</strong></p>${fill(c.email?.html ?? "")}</body></html>`) };
    }
    const parts = compose(() => assemble(c, pack.versions, values));
    // the same frame as the screens' preview: the letterhead, header, footer and logo linked in this exact version
    const frame = await printedFrame(c, pack.versions, parts, async (f) => { const pic = await ports.files.download("studio-assets", f.path); return pic ? `data:${f.mime};base64,${base64(pic)}` : null; });
    return { values, bytes: await ports.pdf({ title, ...frame, ...(policy ? { footer: withPageNumbers(frame.footer, frame.header, versionOf(pack.versions, c.letterhead)?.content) } : {}) }) };
  });
  const mime = email ? "text/html" : "application/pdf";
  if (!(await ports.files.upload("studio-issued", path, bytes, mime))) {
    const raced = await ports.rpc("studio_issued_find", { p_path: path });
    if (raced) return { ...(raced as Record<string, unknown>), repeated: true };
    throw new IssueError("The document could not be stored. Please try again.", 502);
  }
  const items = pack.items.map((i) => ({ ...i, description: "", status: "active" })) as unknown as StudioItem[];
  const used = [...partsUsed(c, pack.versions, items), ...(lang && pack.language ? [{ role: "language", item: pack.language.item, version: lang.id, name: pack.items.find((i) => i.id === pack.language!.item)?.name ?? "Language", number: numberOf(lang) }] : [])];
  return await ports.rpc("studio_docs", { p_action: "issue", p_args: {
    version: version.id, values, parts: used, file_path: path, sha256: await sha256(bytes), size: bytes.length, mime, title,
    subject_kind: kind, subject_id: subjectId, subject_label: String(body.subject_label ?? "").slice(0, 200) || (kind === "manual" ? "Typed in" : ""),
    reissue_of: typeof body.reissue_of === "string" && UUID.test(body.reissue_of) ? body.reissue_of : null, note: String(body.note ?? "").slice(0, 1000), workflow: pack.workflow ?? null } });
}
