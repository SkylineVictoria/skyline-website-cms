// WEBSITE-CMS-1 (owner, 2027-01-02: "everything must be controlled by cms, don't put anything in front end, even color of website too").
// What the public website reads from the database: its theme, its fixed wording, the flows a button may open and each page's sections.
// This file holds no wording and no colour: a value the database does not give stays blank.
// rule-policy: technical website-cms-1 2027-01-02 owner (WEBSITE-CMS-1): reads the website theme, wording and sections from the database; no configurable value here.
import type { CSSProperties } from "react";
import { ramp } from "@/lib/tenantTheme";

export interface WebsiteTheme { colours: Record<string, string>; heading_font: string; body_font: string; text_size: string; corners: string }
export interface WebsiteFont { name: string; stack: string; stylesheet: string }
export interface WebsiteSection { id: string; kind: string; hidden?: boolean; content: Record<string, unknown> }
export interface Website {
  theme: WebsiteTheme | null;
  fonts: WebsiteFont[];
  texts: Record<string, string>;
  flows: Record<string, string>;
  layouts: Record<string, WebsiteSection[]>;
  /** Each published course's next start date (ISO), per side: coe = overseas students, voe = local students. */
  starts: Record<string, { coe?: string; voe?: string }>;
  /** WEBSITE-CMS-2: the current, approved policies; published articles, newest first; events still to come. */
  policies: WebsitePolicy[];
  articles: WebsiteArticle[];
  events: WebsiteEvent[];
  /** WEBSITE-CMS-3: the agencies whose signed agreement is in force. */
  agents: { name: string; country: string; city: string }[];
}
export interface WebsitePolicy { slug: string; title: string; area: string; version: string; approved_on: string; review_on: string }
export interface WebsiteArticle { slug: string; title: string; summary: string; body: string; topic: string; image: string; image_alt: string; author: string; course_slug: string; published_at: string }
// rule-policy: technical website-cms-3 2027-01-02 owner (WEBSITE-CMS-3): drawing and steps of the website, its CMS screens and the employer job board; the database checks every value (fixed rules WEBSITE-CMS-3, EMPLOYER-JOBS); no configurable value.
export interface WebsiteEvent { id: string; title: string; kind: string; starts_at: string; ends_at: string; place: string; summary: string; button_label: string; button_target: string; /** the event's own enquiry address code when it takes bookings, and the places still free ("" = no limit) */ book_code: string; places_left: string }

export const emptyWebsite: Website = { theme: null, fonts: [], texts: {}, flows: {}, layouts: {}, starts: {}, policies: [], articles: [], events: [], agents: [] };

const HEX = /^#[0-9a-f]{6}$/i;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const textMap = (value: unknown): Record<string, string> =>
  isRecord(value) ? Object.fromEntries(Object.entries(value).filter(([, v]) => typeof v === "string")) as Record<string, string> : {};

function readTheme(raw: unknown): WebsiteTheme | null {
  if (!isRecord(raw) || !isRecord(raw.colours)) return null;
  const colours = textMap(raw.colours);
  if (!Object.values(colours).every((c) => HEX.test(c))) return null;
  return { colours, heading_font: String(raw.heading_font ?? ""), body_font: String(raw.body_font ?? ""), text_size: String(raw.text_size ?? ""), corners: String(raw.corners ?? "") };
}

function readSections(raw: unknown): WebsiteSection[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter(isRecord).filter((s) => typeof s.id === "string" && typeof s.kind === "string")
    .map((s) => ({ id: String(s.id), kind: String(s.kind), hidden: s.hidden === true, content: isRecord(s.content) ? s.content : {} }));
}

export function readWebsite(raw: unknown): Website {
  if (!isRecord(raw)) return emptyWebsite;
  const fonts = Array.isArray(raw.fonts) ? raw.fonts.filter(isRecord).map((f) => ({ name: String(f.name ?? ""), stack: String(f.stack ?? ""), stylesheet: String(f.stylesheet ?? "") })) : [];
  const layouts = isRecord(raw.layouts) ? Object.fromEntries(Object.entries(raw.layouts).map(([slug, sections]) => [slug, readSections(sections)])) : {};
  const starts = isRecord(raw.starts) ? Object.fromEntries(Object.entries(raw.starts).filter(([, v]) => isRecord(v)).map(([slug, v]) => [slug, textMap(v)])) : {};
  const rows = <T,>(value: unknown): T[] => (Array.isArray(value) ? value.filter(isRecord).map((row) => Object.fromEntries(Object.entries(row).map(([k, v]) => [k, v == null ? "" : String(v)])) as T) : []);
  return { theme: readTheme(raw.theme), fonts, texts: textMap(raw.texts), flows: textMap(raw.flows), layouts, starts,
    policies: rows<WebsitePolicy>(raw.policies), articles: rows<WebsiteArticle>(raw.articles), events: rows<WebsiteEvent>(raw.events), agents: rows<{ name: string; country: string; city: string }>(raw.agents) };
}

/** How a stored size or shape is drawn. The choice is the database's; these are only the drawing of each choice. */
const SCALE: Record<string, string> = { small: "0.94", standard: "1", large: "1.08" };
const RADIUS: Record<string, string> = { square: "0px", rounded: "10px", round: "18px" };

/** CSS variables for the whole public site, from the published theme. Without a theme there are none. */
export function websiteThemeStyle(theme: WebsiteTheme | null, fonts: WebsiteFont[]): CSSProperties {
  if (!theme) return {};
  const tokens: Record<string, string> = {};
  for (const [key, value] of Object.entries(theme.colours)) tokens[`--w-${key.replace(/_/g, "-")}`] = value;
  const stack = (name: string) => fonts.find((f) => f.name === name)?.stack ?? "";
  const heading = stack(theme.heading_font);
  const body = stack(theme.body_font);
  if (heading) { tokens["--w-font-heading"] = heading; tokens["--font-heading"] = heading; }
  if (body) { tokens["--w-font-body"] = body; tokens["--font-body"] = body; tokens["--font-label"] = body; }
  if (SCALE[theme.text_size]) tokens["--w-scale"] = SCALE[theme.text_size];
  if (RADIUS[theme.corners]) tokens["--w-radius"] = RADIUS[theme.corners];
  // The pages not rebuilt yet draw from the older colour scales: feed them from the same theme so the whole site follows it.
  if (theme.colours.button) { tokens["--brand-primary"] = theme.colours.button; ramp(theme.colours.button, "primary", tokens); }
  if (theme.colours.accent) { tokens["--brand-accent"] = theme.colours.accent; }
  return tokens as CSSProperties;
}

/** Where a button goes: a page of the site or an existing flow. "" when the target is blank or unknown (the button is then not drawn). */
export function targetPath(site: Website, target: unknown): string {
  if (typeof target !== "string" || !target) return "";
  if (target.startsWith("page:")) return target.slice(5).startsWith("/") ? target.slice(5) : "";
  if (target.startsWith("flow:")) return site.flows[target.slice(5)] ?? "";
  return "";
}

export const str = (value: unknown): string => (typeof value === "string" ? value : "");
export const list = (value: unknown): Record<string, unknown>[] => (Array.isArray(value) ? value.filter(isRecord) : []);
