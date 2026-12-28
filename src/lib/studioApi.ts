// DOCUMENT-STUDIO stage 1: the Document Studio engine (public.studio / studio_* tables, migration 20261226220000). Every component is
// versioned Major.Minor.Patch.Revision by the server; versions never change; edits happen in a checked-out working copy.
import { supabase } from "@/pages/admin/lib/supabase";

import type { PageSettings, Ref, RefMode, ReleaseClass, StudioContent, StudioItem, StudioKind, StudioVersion, VersionState } from "../../supabase/functions/_shared/studio-types";
export type { PageSettings, Ref, RefMode, ReleaseClass, StudioContent, StudioItem, StudioKind, StudioVersion, VersionState } from "../../supabase/functions/_shared/studio-types";
export const REF_MODE_LABEL: Record<RefMode, { label: string; hint: string }> = {
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  inherit: { label: "Use the default", hint: "Follows the default of this kind (organisation, department or document type). When the default changes, this follows it in a reviewed change." },
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  follow: { label: "Follow this one", hint: "Stays with the selected item and follows its new approved versions in a reviewed change." },
  pin: { label: "Pin this version", hint: "Stays on exactly this version until you change it." },
};
export interface StudioEvent { id: number; item_id: string; version_id: string | null; action: string; note: string; detail: Record<string, unknown>; actor: string | null; at: string }
export interface WhereUsed { item: string; name: string; kind: StudioKind; version: string; number: string; state: VersionState; depth: number; uses: string }

// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the names and groups of Document Studio sections; display only.
export const KIND_LABEL: Record<StudioKind, { one: string; many: string; icon: string }> = {
  logo: { one: "Logo", many: "Logos", icon: "ri-image-2-line" },
  image: { one: "Image", many: "Images", icon: "ri-image-line" },
  signature: { one: "Signature", many: "Signatures", icon: "ri-quill-pen-line" },
  brand_colour: { one: "Brand colours", many: "Brand colours", icon: "ri-palette-line" },
  font: { one: "Font", many: "Fonts", icon: "ri-font-size" },
  header: { one: "Header", many: "Headers", icon: "ri-layout-top-line" },
  footer: { one: "Footer", many: "Footers", icon: "ri-layout-bottom-line" },
  letterhead: { one: "Letterhead", many: "Letterheads", icon: "ri-file-paper-2-line" },
  page_layout: { one: "Page layout", many: "Page layouts", icon: "ri-layout-4-line" },
  body: { one: "Document body", many: "Document bodies", icon: "ri-article-line" },
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  policy: { one: "Policy", many: "Policies", icon: "ri-shield-check-line" },
  clause: { one: "Clause", many: "Clauses", icon: "ri-paragraph" },
  declaration: { one: "Declaration", many: "Declarations", icon: "ri-checkbox-circle-line" },
  signature_block: { one: "Signature block", many: "Signature blocks", icon: "ri-edit-2-line" },
  form_component: { one: "Form component", many: "Form components", icon: "ri-input-field" },
  email_component: { one: "Email component", many: "Email components", icon: "ri-mail-line" },
  document_template: { one: "Document template", many: "Document templates", icon: "ri-file-text-line" },
  form_template: { one: "Form template", many: "Form templates", icon: "ri-survey-line" },
  email_template: { one: "Email template", many: "Email templates", icon: "ri-mail-settings-line" },
  brand_kit: { one: "Brand kit", many: "Brand kits", icon: "ri-palette-fill" },
  language_profile: { one: "Language and writing style", many: "Language and writing styles", icon: "ri-translate-2" },
};
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export const HTML_KINDS: StudioKind[] = ["header", "footer", "body", "policy", "clause", "declaration", "signature_block", "form_component", "email_component"];
export const PICTURE_KINDS: StudioKind[] = ["logo", "image", "signature"];
export const TEMPLATE_KINDS: StudioKind[] = ["document_template", "form_template", "email_template"];
export const DEFAULT_PAGE: PageSettings = {
  size: "A4", orientation: "portrait", margins: { top: 20, right: 18, bottom: 20, left: 18 }, header_space: 8, footer_space: 8,
  numbering: { show: true, format: "Page {page} of {pages}" }, first_page: { header: true, footer: true }, later_pages: { header: true, footer: true },
};

// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export const numberOf = (v: Pick<StudioVersion, "major" | "minor" | "patch" | "revision">) => `${v.major}.${v.minor}.${v.patch}.${v.revision}`;
/** Newest first, by the four parts as integers (never as text or decimals). */
// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export const byNumber = (a: StudioVersion, b: StudioVersion) => Number(a.major >= 1000) - Number(b.major >= 1000) || b.major - a.major || b.minor - a.minor || b.patch - a.patch || b.revision - a.revision || b.created_at.localeCompare(a.created_at);
/** The version in use of one item's versions: published and started. The number a retired item closes with (from 1000) counts only while
 *  it is the newest one: an item brought back is on its ordinary numbers again. */
export function currentOf(versions: StudioVersion[], now = Date.now()): StudioVersion | null {
  const live = versions.filter((v) => v.state === "published" && v.effective_from && Date.parse(v.effective_from) <= now);
  const last = [...live].sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
  return last && last.major >= 1000 ? last : [...live].sort(byNumber)[0] ?? null;
}
/** The version of an item that is in use now (never one that starts later). */
export const versionInUse = (versions: StudioVersion[], item: string | null | undefined): StudioVersion | undefined => (item ? currentOf(versions.filter((v) => v.item_id === item)) ?? undefined : undefined);
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export const STATE_LABEL: Record<VersionState, string> = { draft: "Draft", in_review: "Waiting for approval", approved: "Approved", rejected: "Rejected", published: "Published" };

const say = (error: { message: string; code?: string } | null, fallback: string) => { if (error) throw new Error(error.message || fallback); };

export async function studio<T = Record<string, unknown>>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc("studio", { p_action: action, p_args: args });
  say(error, "That did not work. Please try again.");
  return data as T;
}
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
export interface StudioDefault { level: "organisation" | "department" | "document_type"; scope: string; slot: StudioKind; item_id: string }
export async function loadStudio(): Promise<{ items: StudioItem[]; versions: StudioVersion[]; defaults: StudioDefault[] }> {
  const [items, versions, defaults] = await Promise.all([
    // rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
    supabase.from("studio_items").select("*").neq("status", "deleted").order("name"),  // STUDIO-DELETE: a deleted item is hidden
    supabase.from("studio_versions").select("id, item_id, kind, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by, created_at"),
    supabase.from("studio_defaults").select("level, scope, slot, item_id"),
  ]);
  say(items.error, "Document Studio could not be loaded."); say(versions.error, "Document Studio could not be loaded.");
  const reg = (defaults.data ?? []) as StudioDefault[];
  const org = new Set(reg.filter((d) => d.level === "organisation").map((d) => d.item_id));
  return { items: ((items.data ?? []) as StudioItem[]).map((i) => ({ ...i, is_default: org.has(i.id) })), versions: (versions.data ?? []) as StudioVersion[], defaults: reg };
}
export async function loadEvents(itemId?: string): Promise<StudioEvent[]> {
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  let q = supabase.from("studio_events").select("*").order("at", { ascending: false }).limit(300);
  if (itemId) q = q.eq("item_id", itemId);
  const { data, error } = await q;
  say(error, "The history could not be loaded.");
  return (data ?? []) as StudioEvent[];
}

// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): a picture is PNG, JPG or WebP up to 5 MB (also checked by storage and the database); no configurable value.
export const PICTURE_TYPES: Record<string, string> = { "image/png": "png", "image/jpeg": "jpg", "image/webp": "webp" };
export const PICTURE_MAX = 5 * 1024 * 1024;
/** Uploads a picture under the organisation's folder; files are never replaced (each upload is a new file). */
export async function uploadPicture(file: File): Promise<NonNullable<StudioContent["file"]>> {
  if (!PICTURE_TYPES[file.type]) throw new Error("A picture is PNG, JPG or WebP.");
  if (file.size > PICTURE_MAX) throw new Error("A picture is at most 5 MB.");
  const { prefix } = await studio<{ prefix: string }>("upload_prefix");
  const path = `${prefix}/${crypto.randomUUID()}.${PICTURE_TYPES[file.type]}`;
  const { error } = await supabase.storage.from("studio-assets").upload(path, file, { contentType: file.type, upsert: false });
  if (error) throw new Error("The picture could not be uploaded. Please try again.");
  return { path, mime: file.type, size: file.size, name: file.name.slice(0, 200) };
}
const signed = new Map<string, { url: string; until: number }>();
export async function pictureUrl(path: string): Promise<string> {
  const hit = signed.get(path);
  if (hit && hit.until > Date.now()) return hit.url;
  const { data, error } = await supabase.storage.from("studio-assets").createSignedUrl(path, 600);
  if (error || !data?.signedUrl) throw new Error("The picture could not be shown.");
  signed.set(path, { url: data.signedUrl, until: Date.now() + 500_000 });
  return data.signedUrl;
}

/** The starting content of a new component of a kind. */
export function blankContent(kind: StudioKind): StudioContent {
  if (kind === "brand_colour") return { colours: [{ name: "Primary", hex: "#ff6b35" }] };
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  if (kind === "page_layout" || kind === "letterhead") return { page: { ...DEFAULT_PAGE } };
  if (kind === "font") return { family: "Arimo", fallback: "Arial, sans-serif" };
  if (kind === "language_profile") return { language: "en-AU", tone: "", date_format: "d MMMM yyyy", currency: "AUD", terms: [] };
  if (kind === "email_template") return { variables: [], blocks: [], email: { subject: "", html: "" } } as StudioContent;
  if (kind === "document_template" || kind === "form_template") return { variables: [], blocks: [] } as StudioContent;
  return {};
}

// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them; no configurable value.
export interface PlanItem { item: string; name: string; kind: StudioKind; depth: number; from: string; from_number: string; to_number: string; blocked: string | null; automations: string[];
  /** Uses the changed one itself (else through something else), which digit moves, and why. */
  direct: boolean; digit: number; reason: string }
export interface ChangePlan { items: PlanItem[]; pinned: Array<{ item: string; name: string; kind: StudioKind }>;
  /** STUDIO-NEEDS-REVIEW: wording that relies on the changed item: not updated, a person reviews it. */
  review?: Array<{ item: string; name: string; kind: StudioKind }> }
/** What publishing a content would do, worked out by the functions that then do it (studio_rel "preview"). */
export interface PublishPreview { changed: boolean; digit: number; from_number: string | null; number: string; reason: string; letterhead: { item: string; version: string } | null; plan: ChangePlan }
/** An item whose wording relies on something that has changed since it was written or last reviewed. */
export interface NeedsReview { item: string; name: string; kind: StudioKind; because: Array<{ item: string; name: string; kind: StudioKind; on: string; now: string }> }
export interface Relations {
  uses: Array<{ role: string; mode: RefMode; item: string; name: string; kind: StudioKind; number: string; latest: string | null; update: boolean; default_item: string | null; version: string }>;
  used_by: Array<{ item: string; name: string; kind: StudioKind; mode: RefMode; number: string; current: boolean; version: string; role: string; uses: string }>;
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  default_for: Array<{ level: StudioDefault["level"]; scope: string }>;
  automations: Array<{ workflow: string; policy: string }>;
  department: string; doc_type: string; impact: ChangePlan;
}
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them; no configurable value.
export async function studioRel<T = Record<string, unknown>>(action: string, args: Record<string, unknown> = {}): Promise<T> {
  const { data, error } = await supabase.rpc("studio_rel", { p_action: action, p_args: args });
  say(error, "That did not work. Please try again.");
  return data as T;
}
/** NAMES-BY-SYSTEM (owner 2026-12-28: "dont allow manual names"; "fix all wizards"): a new item is named by the system, the next free "<Kind> n". */
// rule-policy: technical names-by-system 2026-12-28 owner (LOGO-WIZARD): new items are named by the system; the server refuses a name already used in the kind.
export function freeName(items: StudioItem[], kind: StudioKind): string {
  const base = KIND_LABEL[kind].one;
  const taken = new Set(items.filter((i) => i.kind === kind).map((i) => i.name.trim().toLowerCase()));
  for (let n = items.filter((i) => i.kind === kind).length + 1; ; n++) { const c = `${base} ${n}`; if (!taken.has(c.toLowerCase())) return c; }
}

/** Kinds where only one is in use at a time: the default takes over everything that uses another one. */
export const ONE_IN_USE: StudioKind[] = ["logo", "header", "footer", "letterhead", "brand_kit"];
/** Kinds that can be uploaded as a picture (a header or footer upload prints as a picture across the page). */
export const UPLOAD_KINDS: StudioKind[] = [...PICTURE_KINDS, "header", "footer", "letterhead"];

/** The logo a header holds (HEADER-HOLDS-LOGO): its linked logo part, if any. */
export function headerLogo(header: StudioContent | undefined): Ref | undefined {
  const parts = (header as unknown as Record<string, unknown> | undefined)?.parts;
  return Array.isArray(parts) ? (parts as Array<Record<string, unknown>>).find((p) => p.role === "logo") as unknown as Ref | undefined : undefined;
}

/**
 * HEADER-HOLDS-LOGO (owner 2026-12-28: "if ai is creating stuff we must inherit default stuff header must inherit logo"): the header in
 * use that does not hold a logo yet gets one new version holding the logo in use ("use the one in use"). Returns it, or null.
 */
// rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header in use holds the logo in use; the server makes and checks the version.
export async function headerTakesLogo(): Promise<{ id: string; name: string } | null> {
  const { items, versions } = await loadStudio();
  const top = (id: string) => versionInUse(versions, id);
  // rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header holds the logo in use; trees show what an item is made of and what uses it; the server checks every version.
  const header = items.find((i) => i.kind === "header" && i.is_default && i.status === "active" && !i.checked_out_by);
  // rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header holds the logo in use; trees show what an item is made of and what uses it; the server checks every version.
  const logo = items.find((i) => i.kind === "logo" && i.is_default && i.status === "active");
  const hv = header ? top(header.id) : undefined; const lv = logo ? top(logo.id) : undefined;
  if (!header || !logo || !hv || !lv || hv.content.file || headerLogo(hv.content)) return null;
  const parts = Array.isArray((hv.content as unknown as Record<string, unknown>).parts) ? (hv.content as unknown as { parts: unknown[] }).parts : [];
  const content = { ...hv.content, parts: [...parts, { role: "logo", item: logo.id, version: lv.id, mode: "inherit" }] } as StudioContent;
  const note = `Holds ${logo.name}, the logo in use`;
  await studio("checkout", { item: header.id });
  try {
    await studio("checkin", { item: header.id, note, content });
    await studio("submit", { item: header.id, note });
    // rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header holds the logo in use; trees show what an item is made of and what uses it; the server checks every version.
    await studio("approve", { item: header.id, note });
  } catch (e) { await studio("release", { item: header.id }).catch(() => undefined); throw e; }
  return { id: header.id, name: header.name };
}

// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
export const unsetDefault = (slot: StudioKind, level: StudioDefault["level"] = "organisation", scope = "") => studioRel("unset_default", { slot, level, scope });
/** The default of a kind for a document: its document type first, then its department, then the organisation. */
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
export function defaultOf(defaults: StudioDefault[], slot: StudioKind, department = "", docType = ""): string | null {
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  return (docType && defaults.find((d) => d.slot === slot && d.level === "document_type" && d.scope === docType)?.item_id)
    // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
    || (department && defaults.find((d) => d.slot === slot && d.level === "department" && d.scope === department)?.item_id)
    // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
    || defaults.find((d) => d.slot === slot && d.level === "organisation")?.item_id || null;
}

// VERSION-HISTORY (owner 2026-12-28): what changed in a version, in a few words
export function shortNote(note: string): string {
  const n = (note ?? "").trim();
  let m = n.match(/^Because (.+?) changed to ([\d.]+) \((used directly|\d+ levels down)\)/);
  if (m) return `${m[1]} put in (${m[2]})${m[3] === "used directly" ? "" : ", inside a part"}`;
  m = n.match(/^Uses the newest version of what it is made of \((.+) is now in use\)$/);
  if (m) return `${m[1]} put in`;
  m = n.match(/^Uses (.+) instead of (.+)$/);
  if (m) return `${m[1]} replaced ${m[2]}`;
  m = n.match(/^Holds (.+), the logo in use$/);
  if (m) return `Logo ${m[1]} added`;
  if (/^(Sent from the wizard|Made in the wizard|Uploaded)/i.test(n) || !n) return "First made";
  return n.length > 70 ? `${n.slice(0, 67)}…` : n;
}
