// DOCUMENT-STUDIO stage 1: the Document Studio engine (public.studio / studio_* tables, migration 20261226220000). Every component is
// versioned Major.Minor.Patch.Revision by the server; versions never change; edits happen in a checked-out working copy.
import { supabase } from "@/pages/admin/lib/supabase";

export type StudioKind = "logo" | "image" | "signature" | "brand_colour" | "font" | "header" | "footer" | "letterhead" | "page_layout"
  | "body" | "policy" | "clause" | "declaration" | "signature_block" | "form_component" | "email_component"
  | "document_template" | "form_template" | "email_template" | "brand_kit" | "language_profile";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export type VersionState = "draft" | "in_review" | "approved" | "rejected" | "published";
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
export type ReleaseClass = "major" | "minor" | "patch";
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them; no configurable value.
/** How a link follows its component: inherit the default of its kind, follow the selected item, or pin this version. */
export type RefMode = "inherit" | "follow" | "pin";
export interface Ref { item: string; version: string; mode?: RefMode }
export const REF_MODE_LABEL: Record<RefMode, { label: string; hint: string }> = {
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  inherit: { label: "Use the default", hint: "Follows the default of this kind (organisation, department or document type). When the default changes, this follows it in a reviewed change." },
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  follow: { label: "Follow this one", hint: "Stays with the selected item and follows its new approved versions in a reviewed change." },
  pin: { label: "Pin this version", hint: "Stays on exactly this version until you change it." },
};
export interface PageSettings {
  size: "A4" | "Letter" | "Legal"; orientation: "portrait" | "landscape";
  margins: { top: number; right: number; bottom: number; left: number };
  header_space?: number; footer_space?: number;
  numbering?: { show: boolean; format: string };
  first_page?: { header: boolean; footer: boolean }; later_pages?: { header: boolean; footer: boolean };
}
export interface StudioContent {
  html?: string;
  file?: { path: string; mime: string; size: number; name: string };
  /** brand colours: the list; a letterhead: the linked brand colours. */
  colours?: Array<{ name: string; hex: string }> | Ref;
  family?: string; fallback?: string;
  page?: PageSettings;
  logo?: Ref; header?: Ref; footer?: Ref; font?: Ref;
  /** brand kit: its letterhead and language profile */
  letterhead?: Ref; language?: Ref | string;
  /** language profile */
  tone?: string; date_format?: string; currency?: string; terms?: Array<{ use: string; avoid?: string }>;
}
export interface StudioItem {
  // rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): Document Studio and folder screens (display and steps the server enforces); no configurable value.
  id: string; kind: StudioKind; name: string; description: string; status: "active" | "retired"; copied_from_version: string | null;
  release_class: ReleaseClass | null; checked_out_by: string | null; checked_out_at: string | null; working_from: string | null;
  working_content: StudioContent | null; created_by: string | null; created_at: string;
  /** STUDIO-RELATIONS: the organisation default of its kind (filled in from the Default Registry when Studio loads). */
  is_default?: boolean;
  department?: string; doc_type?: string;
}
export interface StudioVersion {
  id: string; item_id: string; major: number; minor: number; patch: number; revision: number; state: VersionState; content: StudioContent;
  change_note: string; release_class: string | null; based_on: string | null; effective_from: string | null; review_note: string;
  reviewed_by: string | null; reviewed_at: string | null; created_by: string | null; created_at: string;
}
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
export const byNumber = (a: StudioVersion, b: StudioVersion) => b.major - a.major || b.minor - a.minor || b.patch - a.patch || b.revision - a.revision || b.created_at.localeCompare(a.created_at);
// rule-policy: technical document-studio 2026-12-25 owner (DOCUMENT-STUDIO): the version in use is the newest published one whose date has come; display only.
export function currentOf(versions: StudioVersion[], now = Date.now()): StudioVersion | null {
  return versions.filter((v) => v.state === "published" && v.effective_from && Date.parse(v.effective_from) <= now).sort(byNumber)[0] ?? null;
}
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
    supabase.from("studio_items").select("*").order("name"),
    supabase.from("studio_versions").select("id, item_id, major, minor, patch, revision, state, content, change_note, release_class, based_on, effective_from, review_note, reviewed_by, reviewed_at, created_by, created_at"),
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
export interface PlanItem { item: string; name: string; kind: StudioKind; depth: number; from: string; from_number: string; to_number: string; blocked: string | null; automations: string[] }
export interface ChangePlan { items: PlanItem[]; pinned: Array<{ item: string; name: string; kind: StudioKind }> }
export interface Relations {
  uses: Array<{ role: string; mode: RefMode; item: string; name: string; kind: StudioKind; number: string; latest: string | null; update: boolean; default_item: string | null }>;
  used_by: Array<{ item: string; name: string; kind: StudioKind; mode: RefMode; number: string; current: boolean }>;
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
/** Make a component the default of its kind for the organisation, a department or a document type. Returns a change set when documents inherit another default. */
// rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
export const setDefault = (item: string, level: StudioDefault["level"] = "organisation", scope = "") =>
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  studioRel<{ ok?: boolean; set?: string; plan?: ChangePlan }>("set_default", { item, level, scope });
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
