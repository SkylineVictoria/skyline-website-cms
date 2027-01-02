// WEBSITE-CMS-1 (owner 2027-01-02): reading and changing the website's theme, page sections and wording from the CMS. The database
// checks who may change them, what a section may hold, where a button may go and whether a theme can be read.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): display and steps; the database checks every value (fixed rules WEBSITE-CMS-1); no configurable value.
import { supabase } from "@/pages/admin/lib/supabase";
import type { WebsiteFont, WebsiteSection, WebsiteTheme } from "@/lib/website";

export interface ThemeProblem { text: string; background: string; contrast: number }
export interface AdminPage {
  id: string; name: string; slug: string; status: string; draft: WebsiteSection[]; published: WebsiteSection[] | null; changed: boolean;
  draft_updated_at: string | null; draft_updated_by: string | null; published_at: string | null; published_by: string | null;
}
export interface AdminText { key: string; value: string; area: string; note: string; updated_at: string; updated_by: string }
export interface WebsiteAdmin {
  theme: { draft: WebsiteTheme; published: WebsiteTheme | null; problems: ThemeProblem[]; changed: boolean; published_at: string | null; published_by: string };
  fonts: WebsiteFont[];
  kinds: { kind: string; label: string; note: string }[];
  flows: { key: string; label: string; path: string }[];
  texts: AdminText[];
  pages: AdminPage[];
  /** Each published course's kept next start date per calendar (coe = overseas, voe = local), and when it was worked out. */
  starts: { slug: string; name: string; side: string; starts_on: string | null; computed_at: string | null }[];
}

async function call<T>(fn: string, args?: Record<string, unknown>): Promise<T> {
  const r = await supabase.rpc(fn, args);
  if (r.error) throw new Error(/function .* does not exist|schema cache/.test(r.error.message) ? "The website builder needs a database update that is not applied yet." : r.error.message);
  return r.data as T;
}
export const websiteAdmin = () => call<WebsiteAdmin>("cms_website_admin");
export const saveTheme = (theme: WebsiteTheme) => call<{ draft: WebsiteTheme; problems: ThemeProblem[] }>("cms_theme_save", { p_theme: theme });
export const publishTheme = () => call<WebsiteTheme>("cms_theme_publish");
export const revertTheme = () => call<WebsiteTheme | null>("cms_theme_revert");
export const saveLayout = (page: string, sections: WebsiteSection[]) => call<WebsiteSection[]>("cms_page_layout_save", { p_page: page, p_sections: sections });
export const publishLayout = (page: string) => call<WebsiteSection[]>("cms_page_layout_publish", { p_page: page });
export const revertLayout = (page: string) => call<WebsiteSection[] | null>("cms_page_layout_revert", { p_page: page });
export const refreshStart = (slug: string, side: string) => call<string | null>("website_start_refresh", { p_slug: slug, p_side: side });
export const setSiteText = (key: string, value: string) => call<string>("cms_site_text_set", { p_key: key, p_value: value });

/** WCAG contrast of two six-digit colours, as the database works it out (for flagging while a colour is being picked). */
export function contrast(a: string, b: string): number {
  const lum = (hex: string) => [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
    .reduce((sum, c, index) => sum + c * [0.2126, 0.7152, 0.0722][index], 0);
  const [x, y] = [lum(a), lum(b)];
  return Math.round(((Math.max(x, y) + 0.05) / (Math.min(x, y) + 0.05)) * 100) / 100;
}
export const THEME_PAIRS: [string, string][] = [["text", "page_bg"], ["text", "soft_bg"], ["muted_text", "page_bg"], ["muted_text", "soft_bg"], ["button_text", "button"],
  ["link", "page_bg"], ["link", "soft_bg"], ["link", "badge_bg"], ["dark_text", "dark_bg"]];
export function themeProblems(theme: WebsiteTheme): ThemeProblem[] {
  return THEME_PAIRS.filter(([fg, bg]) => /^#[0-9a-f]{6}$/i.test(theme.colours[fg] ?? "") && /^#[0-9a-f]{6}$/i.test(theme.colours[bg] ?? ""))
    .map(([fg, bg]) => ({ text: fg, background: bg, contrast: contrast(theme.colours[fg], theme.colours[bg]) })).filter((p) => p.contrast < 4.5);
}

// WEBSITE-CMS-2 (owner 2027-01-02): articles and events written in the CMS.
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): display and steps; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
export interface AdminArticle { id: string; slug: string; title: string; summary: string; body: string; topic: string; image: string; image_alt: string; author: string; course_slug: string; status: string; published_at: string | null; updated_at: string; updated_by: string }
export interface AdminEvent { id: string; title: string; kind: string; starts_at: string; ends_at: string | null; place: string; summary: string; button_label: string; button_target: string; status: string; updated_at: string; takes_bookings: boolean; places: number | null; booked: number; book_code: string | null }
export interface WebsiteContent { articles: AdminArticle[]; events: AdminEvent[]; courses: { id: string; slug: string; name: string; code: string | null; duration: string | null; mode: string | null; level: string | null }[] }
export const websiteContent = () => call<WebsiteContent>("cms_website_content_admin");
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
export const saveArticle = (article: Partial<AdminArticle>) => call<string>("cms_article_save", { p: article });
export const publishArticle = (id: string, on: boolean) => call<string>("cms_article_publish", { p_id: id, p_on: on });
export const deleteArticle = (id: string) => call<null>("cms_article_delete", { p_id: id });
// rule-policy: technical website-cms-2 2027-01-02 owner (WEBSITE-CMS-2): drawing and steps of the website and its CMS screens; the database checks every value (fixed rules WEBSITE-CMS-2); no configurable value.
export const saveEvent = (event: Partial<AdminEvent>) => call<string>("cms_event_save", { p: event });
export const deleteEvent = (id: string) => call<null>("cms_event_delete", { p_id: id });

/** WEBSITE-CMS-4: asks the AI for an article draft from the facts given. Nothing is saved; the person edits, saves and publishes. */
export async function askArticleDraft(words: Record<string, unknown>, courseId: string | null): Promise<{ title: string; summary: string; body: string }> {
  const { data, error } = await supabase.functions.invoke("social-maker", { body: { action: "article", words, courseId } });
  if (error) {
    let message = "The AI could not write a draft just now. Nothing was changed.";
    if (error.context instanceof Response) { try { message = ((await error.context.json()) as { error?: string }).error || message; } catch { /* keep the plain message */ } }
    throw new Error(message);
  }
  return (data as { article: { title: string; summary: string; body: string } }).article;
}
