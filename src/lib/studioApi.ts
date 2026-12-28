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
    // rule-policy: technical studio-unique-versions 2026-12-28 owner (STUDIO-UNIQUE-VERSIONS): unique numbers and names per kind, retired numbering, delete, tree; the server enforces them, no configurable value.
    supabase.from("studio_items").select("*").neq("status", "deleted").order("name"),  // STUDIO-DELETE: a deleted item is hidden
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
export interface ChangePlan { items: PlanItem[]; pinned: Array<{ item: string; name: string; kind: StudioKind }>;
  /** STUDIO-NEEDS-REVIEW: wording that relies on the changed item: not updated, a person reviews it. */
  review?: Array<{ item: string; name: string; kind: StudioKind }> }
/** An item whose wording relies on something that has changed since it was written or last reviewed. */
export interface NeedsReview { item: string; name: string; kind: StudioKind; because: Array<{ item: string; name: string; kind: StudioKind; on: string; now: string }> }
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
export async function setDefault(item: string, level: StudioDefault["level"] = "organisation", scope = "") {
  // rule-policy: technical studio-relations 2026-12-26 owner (STUDIO-RELATIONS): relationships, defaults and change sets as the server enforces them (fixed rules STUDIO-RELATIONS); no configurable value.
  const r = await studioRel<{ ok?: boolean; set?: string; plan?: ChangePlan; moved?: string[] }>("set_default", { item, level, scope });
  // DIGITS-FOR-PARTS (owner 2026-12-28: "we have given dedicated digit to track dependencies child version"): items that use the
  // default get their new version from the server's change set: the second digit when they use it directly, the third deeper down
  if (r.set && level === "organisation") {
    const plan = r.plan?.items ?? [];
    // rule-policy: technical digits-for-parts 2026-12-28 owner (STUDIO-LEVEL-VERSIONS): items using the one in use follow the default; a new default gives them the second digit (third deeper); the server numbers and checks every version.
    await studioRel("approve", { set: r.set, class: "minor", note: "The one in use changed" });
    r.moved = plan.map((p) => p.name); r.set = undefined;
  }
  if (level === "organisation") r.moved = [...new Set([...(r.moved ?? []), ...await takeOver(item)])];
  return r;
}

/** Every reference to one item inside a content tree, pointed at another item's version (the way it was linked is kept). */
export function swapRef(v: unknown, from: string, to: string, version: string): unknown {
  if (Array.isArray(v)) return v.map((x) => swapRef(x, from, to, version));
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (o.item === from) return { ...o, item: to, version };
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, swapRef(x, from, to, version)]));
  }
  return v;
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

/**
 * ONE-LOGO (owner 2026-12-28: "default must take over items"; "we must move to default"): after a logo becomes the default, every
 * active item whose version in use points at another logo gets a new approved version pointing at the default. Returns their names.
 */
// rule-policy: technical one-logo 2026-12-28 owner (LOGO-WIZARD): one logo in use; the default takes over every item using another logo; the server makes and checks every version.
export interface TakeOverStep { item: StudioItem; current: StudioVersion; from: string[]; content: StudioContent }
/** What a take-over changes: each active item whose version in use points at another item of the same kind, and its new content. */
export function takeOverPlan(items: StudioItem[], versions: StudioVersion[], itemId: string, use?: StudioVersion): TakeOverStep[] {
  const it = items.find((i) => i.id === itemId);
  if (!it) return [];
  const top = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber)[0];
  const mine = use ?? top(it.id);
  if (!mine) return [];
  const others = items.filter((i) => i.kind === it.kind && i.id !== it.id).map((i) => i.id);
  const out: TakeOverStep[] = [];
  for (const d of items) {
    // rule-policy: technical names-by-system 2026-12-28 owner (LOGO-WIZARD): new items are named by the system; pick from three designs; one logo in use; the server checks every step.
    if (d.kind === it.kind || d.status !== "active") continue;
    const current = top(d.id);
    if (!current) continue;
    const text = JSON.stringify(current.content);
    const from = others.filter((f) => text.includes(f));
    if (!from.length) continue;
    const content = from.reduce<unknown>((c, f) => swapRef(c, f, it.id, mine.id), current.content) as StudioContent;
    if (JSON.stringify(content) !== text) out.push({ item: d, current, from, content });
  }
  return out;
}

/**
 * DIGITS-FOR-PARTS (owner 2026-12-28): everything that uses an item and is not on its newest version yet gets its new version from the
 * server's change set ("Because <name> changed …"): the second digit when it uses it directly, the third further up. Returns their names.
 */
// rule-policy: technical digits-for-parts 2026-12-28 owner (STUDIO-LEVEL-VERSIONS): a part's change reaches what uses it through the server's change set and its digits; no configurable value.
export async function catchUp(itemId: string, note = "A part it uses changed"): Promise<string[]> {
  const p = await studioRel<{ set?: string; plan?: ChangePlan }>("prepare", { item: itemId, note }).catch(() => ({} as { set?: string; plan?: ChangePlan }));
  if (!p.set) return [];
  // rule-policy: technical digits-for-parts 2026-12-28 owner (STUDIO-LEVEL-VERSIONS): a part's change reaches what uses it through the server's change set and its digits; no configurable value.
  const r = await studioRel<{ made?: Array<{ name: string }> }>("approve", { set: p.set, class: "minor", note });
  return (r.made ?? []).map((m) => m.name);
}

/** The logo a header holds (HEADER-HOLDS-LOGO): its linked logo part, if any. */
export function headerLogo(header: StudioContent | undefined): Ref | undefined {
  const parts = (header as unknown as Record<string, unknown> | undefined)?.parts;
  return Array.isArray(parts) ? (parts as Array<Record<string, unknown>>).find((p) => p.role === "logo") as unknown as Ref | undefined : undefined;
}

/** Links to these items become "use the default" (inherit): a new default then reaches them through the server's change set. */
export function toDefaultLinks(v: unknown, ids: Set<string>): unknown {
  if (Array.isArray(v)) return v.map((x) => toDefaultLinks(x, ids));
  if (v && typeof v === "object") {
    const o = v as Record<string, unknown>;
    if (typeof o.item === "string" && ids.has(o.item) && o.mode !== "inherit" && o.mode !== "pin" && o.role !== "relies_on") return { ...o, mode: "inherit" };
    return Object.fromEntries(Object.entries(o).map(([k, x]) => [k, toDefaultLinks(x, ids)]));
  }
  return v;
}

/** True when an active item's version in use points at an older version of this one (it has not caught up yet). */
export function behindOn(items: StudioItem[], versions: StudioVersion[], id: string): boolean {
  const top = (x: string) => versions.filter((v) => v.item_id === x && v.state === "published").sort(byNumber)[0];
  const now = top(id);
  if (!now) return false;
  const kin = new Set(items.filter((i) => i.kind === items.find((x) => x.id === id)?.kind).map((i) => i.id));
  const old = (v: unknown): boolean => Array.isArray(v) ? v.some(old) : v && typeof v === "object" ? ((() => { const o = v as Record<string, unknown>;
    return (o.item === id && o.version !== now.id) || (typeof o.item === "string" && kin.has(o.item) && o.mode !== "inherit" && o.mode !== "pin" && o.role !== "relies_on"); })() || Object.values(v as Record<string, unknown>).some(old)) : false;
  // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): the one in use takes over at every level; the server checks every step.
  return items.some((d) => d.status === "active" && d.id !== id && !d.checked_out_by && old(top(d.id)?.content));
}

/**
 * HEADER-HOLDS-LOGO (owner 2026-12-28: "if ai is creating stuff we must inherit default stuff header must inherit logo"): the header in
 * use that does not hold a logo yet gets one new version holding the logo in use ("use the one in use"). Returns its name, or "".
 */
// rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header in use holds the logo in use; the server makes and checks the version.
export async function headerTakesLogo(): Promise<string> {
  const { items, versions } = await loadStudio();
  const top = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber)[0];
  // rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header holds the logo in use; trees show what an item is made of and what uses it; the server checks every version.
  const header = items.find((i) => i.kind === "header" && i.is_default && i.status === "active" && !i.checked_out_by);
  // rule-policy: technical header-holds-logo 2026-12-28 owner (LOGO-WIZARD): the header holds the logo in use; trees show what an item is made of and what uses it; the server checks every version.
  const logo = items.find((i) => i.kind === "logo" && i.is_default && i.status === "active");
  const hv = header ? top(header.id) : undefined; const lv = logo ? top(logo.id) : undefined;
  if (!header || !logo || !hv || !lv || hv.content.file || headerLogo(hv.content)) return "";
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
  await catchUp(header.id, `Because ${header.name} now holds the logo`);
  return header.name;
}

let takingOver: Promise<string[]> | null = null;
/** One take-over at a time (a second call waits for the first, then finds nothing left to move). */
export async function takeOver(itemId: string): Promise<string[]> {
  while (takingOver) await takingOver.catch(() => undefined);
  const run = (async () => {
    const first = await loadStudio();
    const it = first.items.find((i) => i.id === itemId);
    if (!it || !ONE_IN_USE.includes(it.kind)) return [];
    const others = first.items.filter((i) => i.kind === it.kind && i.id !== it.id).map((i) => i.id);
    // the new one, and every item moved in this run: whatever uses them is brought to their newest version too (all the way up)
    const fresh = new Set<string>([it.id]);
    const kindIds = new Set<string>([it.id, ...others]);
    const moved: string[] = [];
    for (let round = 0; round < 6; round++) {
      const { items, versions } = round ? await loadStudio() : first;
      const top = (id: string) => versions.filter((v) => v.item_id === id && v.state === "published").sort(byNumber)[0];
      const mine = top(it.id);
      if (!mine) return moved;
      let changed = false;
      for (const d of items) {
        // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): the one in use takes over at every level; the server checks every step.
        if (d.kind === it.kind || d.status !== "active" || d.checked_out_by) continue;
        const current = top(d.id);
        if (!current) continue;
        const text = JSON.stringify(current.content);
        const olds = others.filter((f) => text.includes(f));
        const content = toDefaultLinks(olds.reduce<unknown>((c, f) => swapRef(c, f, it.id, mine.id), current.content), kindIds) as StudioContent;
        if (JSON.stringify(content) === text) continue;
        const note = olds.length ? `Uses ${it.name} instead of ${items.find((i) => i.id === olds[0])?.name ?? "the old one"}` : `Uses the newest version of what it is made of (${it.name} is now in use)`;
        await studio("checkout", { item: d.id });
        try {
          await studio("checkin", { item: d.id, note, content });
          await studio("submit", { item: d.id, note });
          // rule-policy: technical one-in-use 2026-12-28 owner (LOGO-WIZARD): the one in use takes over at every level; the server checks every step.
          await studio("approve", { item: d.id, note });
        } catch (e) { await studio("release", { item: d.id }).catch(() => undefined); throw e; }
        fresh.add(d.id); changed = true;
        if (!moved.includes(d.name)) moved.push(d.name);
      }
      if (!changed) break;
    }
    // whatever uses the new one or the items just moved catches up through the server: second digit when it uses them directly,
    // third further up (DIGITS-FOR-PARTS), never a new first digit
    for (const id of fresh) moved.push(...(await catchUp(id)).filter((n) => !moved.includes(n)));
    return moved;
  })();
  takingOver = run;
  try { return await run; } finally { if (takingOver === run) takingOver = null; }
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
