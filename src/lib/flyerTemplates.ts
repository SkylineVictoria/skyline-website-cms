/**
 * COURSE-FLYER-TEMPLATES (owner 2026-12-22): the course flyer's stored designs (public.cms_flyer_templates) and the free-photo search.
 * Free photos come from Wikimedia Commons (no key; FLYER-PHOTOS-COMMONS 2026-12-22, Openverse allows only 10 searches a day without a
 * key and stays as the fallback), limited to public-domain, CC0, CC BY and CC BY-SA photos (the free-to-use ones first); the credit is printed on the flyer; a chosen photo is copied into the CMS media bucket when the template is saved, so the template never depends on
 * the outside site.
 */
import { supabase } from "@/pages/admin/lib/supabase";
import { friendlyDbError } from "@/pages/admin/lib/rto";
import { uploadCmsImage } from "@/pages/admin/lib/storage";
import type { FlyerLayout } from "@/lib/courseFlyerPdf";

export interface FlyerTemplate {
  id: string; name: string; layout: FlyerLayout; accent: string | null; dark: string | null;
  photo_url: string | null; photo_credit: string | null; tagline: string | null;
  show_fees: boolean | null; show_intakes: boolean; show_units: boolean; is_default: boolean; built_in: boolean; updated_at: string;
}
// rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
export type FlyerTemplateDraft = Omit<FlyerTemplate, "id" | "is_default" | "built_in" | "updated_at">;

// rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
const COLUMNS = "id, name, layout, accent, dark, photo_url, photo_credit, tagline, show_fees, show_intakes, show_units, is_default, built_in, updated_at";
const NO_RIGHTS = "Only an Admin or an RTO Manager can change the flyer templates.";

export const draftOf = (t: FlyerTemplate): FlyerTemplateDraft => ({
  name: t.name, layout: t.layout, accent: t.accent, dark: t.dark, photo_url: t.photo_url, photo_credit: t.photo_credit, tagline: t.tagline,
  show_fees: t.show_fees, show_intakes: t.show_intakes, show_units: t.show_units,
});

export async function listFlyerTemplates(): Promise<FlyerTemplate[]> {
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): default first, then built-in, then by name; display order only.
  const { data, error } = await supabase.from("cms_flyer_templates").select(COLUMNS).order("is_default", { ascending: false }).order("built_in", { ascending: false }).order("name");
  if (error) throw new Error(friendlyDbError(error));
  return (data ?? []) as FlyerTemplate[];
}

/** A photo still on an outside address (a free photo just picked) is copied into the CMS media bucket first. */
async function keepPhoto(draft: FlyerTemplateDraft): Promise<FlyerTemplateDraft> {
  if (!draft.photo_url || !isFreePhotoUrl(draft.photo_url)) return draft;
  const res = await fetch(draft.photo_url);
  if (!res.ok) throw new Error("The free photo could not be downloaded. Pick another photo.");
  const blob = await res.blob();
  const type = ["image/png", "image/jpeg", "image/webp", "image/gif"].includes(blob.type) ? blob.type : "image/jpeg";
  const url = await uploadCmsImage(new File([blob], `flyer-photo.${type.split("/")[1]}`, { type }));
  return { ...draft, photo_url: url };
}

const clean = (d: FlyerTemplateDraft): FlyerTemplateDraft => ({ ...d, name: d.name.trim(), tagline: d.tagline?.trim() || null });

export async function saveFlyerTemplate(id: string, draft: FlyerTemplateDraft): Promise<FlyerTemplate> {
  const row = clean(await keepPhoto(draft));
  const { data, error } = await supabase.from("cms_flyer_templates").update(row).eq("id", id).select(COLUMNS);
  if (error) throw new Error(/duplicate key/i.test(error.message) ? "A template with that name already exists." : friendlyDbError(error));
  if (!data?.length) throw new Error(NO_RIGHTS);
  return data[0] as FlyerTemplate;
}

export async function createFlyerTemplate(draft: FlyerTemplateDraft): Promise<FlyerTemplate> {
  const row = clean(await keepPhoto(draft));
  if (!row.name) throw new Error("Give the new template a name.");
  const { data, error } = await supabase.from("cms_flyer_templates").insert(row).select(COLUMNS);
  if (error) throw new Error(/duplicate key/i.test(error.message) ? "A template with that name already exists." : /row-level security/i.test(error.message) ? NO_RIGHTS : friendlyDbError(error));
  return (data ?? [])[0] as FlyerTemplate;
}

export async function setDefaultFlyerTemplate(id: string): Promise<void> {
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
  const { error } = await supabase.rpc("cms_flyer_template_set_default", { p_id: id });
  if (error) throw new Error(friendlyDbError(error));
}

export async function deleteFlyerTemplate(id: string): Promise<void> {
  const { data, error } = await supabase.from("cms_flyer_templates").delete().eq("id", id).select("id");
  if (error) throw new Error(friendlyDbError(error));
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): the database keeps the built-in and default templates; message only.
  if (!data?.length) throw new Error("The built-in designs and the default template are kept. Make another template the default first, or copy this one.");
}

export async function renameFlyerTemplate(id: string, name: string): Promise<void> {
  if (!name.trim()) throw new Error("Give the template a name.");
  const { data, error } = await supabase.from("cms_flyer_templates").update({ name: name.trim() }).eq("id", id).select("id");
  if (error) throw new Error(/duplicate key/i.test(error.message) ? "A template with that name already exists." : friendlyDbError(error));
  if (!data?.length) throw new Error(NO_RIGHTS);
}

// ---- Free photos (Wikimedia Commons first, Openverse as the fallback) ----
export interface FreePhoto { id: string; title: string; creator: string | null; license: string; thumb: string; full: string; source: string | null; width: number | null; height: number | null; site: string }
const OPENVERSE = "https://api.openverse.org/v1/images";
const COMMONS_API = "https://commons.wikimedia.org/w/api.php";
const COMMONS_FILES = /^https:\/\/(upload|thumb)\.wikimedia\.org\//;
export const isFreePhotoUrl = (url: string) => url.startsWith(OPENVERSE + "/") || COMMONS_FILES.test(url);
// rule-policy: technical flyer-photos-commons 2026-12-22 owner (FLYER-PHOTOS-COMMONS): the busy message only; no configurable value.
const BUSY = "The free photo library is busy. Try again in a minute.";
// rule-policy: technical flyer-photos-commons 2026-12-22 owner (FLYER-PHOTOS-COMMONS): turns the library's HTML credit into plain text; no configurable value.
const plain = (html: unknown) => String(html ?? "").replace(/<[^>]*>/g, " ").replace(/&amp;/g, "&").replace(/&quot;/g, '"').replace(/&#0?39;/g, "'").replace(/\s+/g, " ").trim();
// rule-policy: technical flyer-photos-commons 2026-12-22 owner (FLYER-PHOTOS-COMMONS): only licences that allow use on a flyer with a printed credit; no configurable value.
const FLYER_LICENCE = /^(cc0|public domain|pd\b|pdm|cc by(-sa)? \d)/i;
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms));

async function searchCommons(q: string, page: number): Promise<{ photos: FreePhoto[]; more: boolean }> {
  // rule-policy: technical flyer-photos-commons 2026-12-22 owner (FLYER-PHOTOS-COMMONS): 40 files a page, a 1280-pixel copy for the flyer and a 330-pixel one for the grid; no configurable value.
  const params = new URLSearchParams({ action: "query", format: "json", origin: "*", generator: "search", gsrnamespace: "6", gsrsearch: `${q} filetype:bitmap`, gsrlimit: "40", gsroffset: String((page - 1) * 40), prop: "imageinfo", iiprop: "url|extmetadata|size|mime", iiurlwidth: "1280", iiextmetadatafilter: "LicenseShortName|Artist|ObjectName" });
  // Commons answers "too busy" now and then: two quiet retries before giving up.
  let json = null as unknown as { error?: { code?: string }; continue?: unknown; query?: { pages?: Record<string, { pageid: number; title: string; index?: number; imageinfo?: Array<Record<string, unknown>> }> } };
  for (let attempt = 0; ; attempt += 1) {
    const res = await fetch(`${COMMONS_API}?${params}`);
    // rule-policy: technical flyer-photos-commons 2026-12-22 owner (FLYER-PHOTOS-COMMONS): two retries, 1 s and 2 s apart, on the library's own busy answer; no configurable value.
    const busy = res.status === 429 || res.status >= 500;
    if (!busy && !res.ok) throw new Error("The free photo library did not answer. Try again in a moment.");
    if (!busy) { json = await res.json(); if (!json.error) break; }
    if (attempt >= 2) throw new Error(BUSY);
    await wait(1000 * (attempt + 1));
  }
  const pages = Object.values(json.query?.pages ?? {}).sort((a, b) => (a.index ?? 0) - (b.index ?? 0));
  const photos: FreePhoto[] = [];
  for (const pg of pages) {
    const ii = pg.imageinfo?.[0]; if (!ii) continue;
    const meta = (ii.extmetadata ?? {}) as Record<string, { value?: unknown }>;
    const license = plain(meta.LicenseShortName?.value);
    const width = Number(ii.width), height = Number(ii.height), full = String(ii.thumburl ?? "");
    // rule-policy: technical flyer-photos-commons 2026-12-22 owner (FLYER-PHOTOS-COMMONS): landscape photos at least 1000 pixels wide fill the cover; no configurable value.
    if (!FLYER_LICENCE.test(license) || !/^image\/(jpeg|png)$/.test(String(ii.mime)) || width < 1000 || width < height * 1.1 || !COMMONS_FILES.test(full)) continue;
    const name = pg.title.replace(/^File:/, "").replace(/\.[a-z0-9]+$/i, "").replace(/_/g, " ");
    photos.push({ id: `commons-${pg.pageid}`, title: plain(meta.ObjectName?.value) || name, creator: plain(meta.Artist?.value).slice(0, 80) || null, license,
      thumb: full.replace("/1280px-", "/330px-"), full, source: String(ii.descriptionurl ?? "") || null, width, height, site: "Wikimedia Commons" });
  }
  photos.sort((a, b) => Number(/-sa/i.test(a.license)) - Number(/-sa/i.test(b.license)));
  return { photos, more: Boolean(json.continue) };
}

async function searchOpenverse(q: string, page: number): Promise<{ photos: FreePhoto[]; more: boolean }> {
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): CC0 / public-domain photos only (no credit needed), 18 a page; no configurable value.
  const params = new URLSearchParams({ q, license: "cc0,pdm", category: "photograph", aspect_ratio: "wide", page_size: "18", page: String(page), mature: "false" });
  const res = await fetch(`${OPENVERSE}/?${params}`);
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): the library's own rate limit; message only.
  if (res.status === 429) throw new Error(BUSY);
  if (!res.ok) throw new Error("The free photo library did not answer. Try again in a moment.");
  const json = await res.json() as { page_count?: number; results?: Array<Record<string, unknown>> };
  const photos = (json.results ?? []).map((r) => ({
    id: String(r.id), title: String(r.title ?? "Photo"), creator: r.creator ? String(r.creator) : null, license: String(r.license ?? "cc0").toUpperCase(),
    thumb: `${OPENVERSE}/${r.id}/thumb/`, full: `${OPENVERSE}/${r.id}/thumb/?full_size=true`,
    source: r.foreign_landing_url ? String(r.foreign_landing_url) : null,
    width: typeof r.width === "number" ? r.width : null, height: typeof r.height === "number" ? r.height : null, site: "Openverse",
  }));
  return { photos, more: page < Number(json.page_count ?? 0) };
}

const found = new Map<string, { photos: FreePhoto[]; more: boolean }>();
export async function searchFreePhotos(query: string, page = 1): Promise<{ photos: FreePhoto[]; more: boolean }> {
  const q = query.trim();
  if (!q) return { photos: [], more: false };
  const key = `${q.toLowerCase()}|${page}`;
  const kept = found.get(key); if (kept) return kept;
  let out: { photos: FreePhoto[]; more: boolean } | null = null; let first: unknown = null;
  try { out = await searchCommons(q, page); } catch (e) { first = e; }
  if (!out || (!out.photos.length && !out.more)) {
    try { const ov = await searchOpenverse(q, page); if (ov.photos.length || !out) out = ov; }
    catch (e) { if (!out) throw first instanceof Error && first.message !== "Failed to fetch" ? first : e instanceof Error && e.message === BUSY ? e : new Error("The free photo library could not be reached. Try again in a moment."); }
  }
  found.set(key, out);
  return out;
}

/** A starting search and quick words for a course's photos, from the words in its name. */
export function photoWords(courseName: string): { query: string; quick: string[] } {
  const n = courseName.toLowerCase();
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): suggested search words only; staff can type any search; no configurable value.
  if (/vehicle|automotive|mechanic|motor/.test(n)) return { query: "car engine", quick: ["car engine", "auto repair", "mechanic", "car workshop", "students"] };
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): suggested search words only; no configurable value.
  if (/management|business|leadership|project/.test(n)) return { query: "business meeting", quick: ["business meeting", "office", "teamwork", "laptop", "students"] };
  // rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): suggested search words only; no configurable value.
  if (/cookery|hospitality|kitchen|commercial cook/.test(n)) return { query: "chef kitchen", quick: ["chef kitchen", "cooking", "restaurant", "students"] };
  return { query: "classroom students", quick: ["classroom students", "training", "office", "workshop"] };
}

export const freePhotoCredit = (p: FreePhoto) => `${p.title}${p.creator ? ` by ${p.creator}` : ""} (${p.license === "PDM" ? "public domain" : p.license}) via ${p.site}${p.source ? `: ${p.source}` : ""}`.slice(0, 300);
