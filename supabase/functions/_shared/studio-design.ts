// STUDIO-DESIGN (owner 2026-12-25: "premium, context-aware AI Design Assistant" for Document Studio): the design engine.
// The AI never writes HTML or code here: it answers with a small structured design (choices from fixed lists, a palette of semantic
// colour roles and plain wording), which is checked and then drawn by this file into the same HTML the Studio and the PDF engine already
// print (tables, cell shading, rules, Arimo) and, for logos, into an SVG drawn by the browser into a PNG. Colours are fixed to readable
// contrast, a page number is printed once (footer only), and only the organisation's public details are sent to the AI.
// Runtime-neutral (no network, no DOM): document-signing (Deno), the browser and the offline tests load it.
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the structure of AI design options and how they are drawn; no configurable value.
import { contrast, readable, shade, isHex } from "./letterhead-design.ts";

/* ------------------------------------------------------------------ colour roles */
export const ROLES = ["primary", "secondary", "accent", "heading", "body", "background", "border", "muted"] as const;
export type Role = typeof ROLES[number];
export type Palette = Record<Role, string>;
export const ROLE_LABEL: Record<Role, string> = {
  primary: "Primary", secondary: "Secondary", accent: "Accent", heading: "Headings", body: "Body text", background: "Background", border: "Lines and borders", muted: "Small print",
};
const isRole = (v: unknown): v is Role => (ROLES as readonly unknown[]).includes(v);

/** A palette made from up to three brand colours (the rest worked out), always readable. */
export function paletteFrom(colours: string[]): Palette {
  const c = colours.filter(isHex);
  const primary = c[0] ?? "#1F2A44", secondary = c[1] ?? shade(primary, 0.7), accent = c[2] ?? c[1] ?? "#F26B21";
  return fixPalette({ primary, secondary, accent, heading: primary, body: "#222222", background: "#FFFFFF", border: shade(primary, 1.75), muted: "#555555" });
}
/**
 * Every role readable and print-friendly: a white or near-white page, body text and headings at least 4.5:1 (WCAG AA) against it,
 * small print at least 4.5:1, borders visible (at least 1.3:1). Colours that fail are darkened step by step, never swapped for others.
 */
export function fixPalette(p: Partial<Record<Role, unknown>>, fallback?: Palette): Palette {
  const base = fallback ?? { primary: "#1F2A44", secondary: "#3B4A6B", accent: "#F26B21", heading: "#1F2A44", body: "#222222", background: "#FFFFFF", border: "#D0D5DD", muted: "#555555" };
  const pick = (r: Role) => (isHex(p[r]) ? String(p[r]).toUpperCase() : base[r].toUpperCase());
  let background = pick("background");
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): documents print on a light page (luminance check); no configurable value.
  if (contrast(background, "#000000") < 15) background = "#FFFFFF";
  const out = {} as Palette;
  for (const r of ROLES) out[r] = pick(r);
  out.background = background;
  out.body = readable(out.body, background, 7);
  out.heading = readable(out.heading, background, 4.5);
  out.muted = readable(out.muted, background, 4.5);
  out.primary = readable(out.primary, background, 3);
  out.secondary = readable(out.secondary, background, 3);
  out.accent = readable(out.accent, background, 2);
  for (let i = 0; i < 12 && contrast(out.border, background) < 1.3; i++) out.border = shade(out.border, 0.92);
  return out;
}
/** Text on a filled band: white when it reads (4.5:1), otherwise the body colour. */
export const onFill = (fill: string, p: Palette) => (contrast("#FFFFFF", fill) >= 4.5 ? "#FFFFFF" : contrast(p.body, fill) >= 4.5 ? p.body : "#000000");

/* ------------------------------------------------------------------ the structured designs */
export const DESIGN_KINDS = ["logo", "palette", "font", "page_layout", "header", "footer", "letterhead", "wording", "template"] as const;
export type DesignKind = typeof DESIGN_KINDS[number];
/** The Studio component kinds each design kind serves. */
export const KIND_OF: Record<string, DesignKind> = {
  logo: "logo", brand_colour: "palette", font: "font", page_layout: "page_layout", header: "header", footer: "footer", letterhead: "letterhead",
  body: "wording", policy: "wording", clause: "wording", declaration: "wording", signature_block: "wording", form_component: "wording", email_component: "wording",
  document_template: "template", form_template: "template", email_template: "template",
};
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the fixed choices a design is made of; no configurable value.
export const LOGO_LAYOUTS = ["symbol_left", "symbol_above", "badge", "wordmark", "wordmark_rule", "monogram", "emblem", "split"] as const;
export const LOGO_SYMBOLS = ["none", "custom", "initials", "book", "cap", "leaf", "star", "arrow", "globe", "shield", "spark", "tower", "wave"] as const;
export const LOGO_SHAPES = ["none", "circle", "square", "rounded", "shield", "hexagon", "diamond"] as const;
export const LOGO_FONTS = ["Arial", "Helvetica", "Georgia", "Trebuchet MS", "Verdana", "Times New Roman", "Tahoma", "Palatino Linotype", "Garamond", "Century Gothic"] as const;
export const HEADER_LAYOUTS = ["logo_left", "logo_right", "logo_centre", "band", "split_codes", "minimal"] as const;
export const FOOTER_LAYOUTS = ["single_line", "two_column", "three_column", "centred", "band"] as const;
export const ACCENTS = ["none", "rule", "thick_rule", "double_rule", "band", "side_bar"] as const;
export const LINE_ROLES = ["name", "legal", "tagline", "codes", "address", "contact", "web", "abn", "page"] as const;
export const SIZES = ["xl", "l", "m", "s", "xs"] as const;
export const SPACINGS = ["compact", "normal", "airy"] as const;
export const FONT_CHOICES = ["Arimo", "Inter", "Georgia", "Calibri", "Helvetica", "Merriweather", "Source Sans Pro", "Lato", "Open Sans", "Roboto"] as const;
type OneOf<T extends readonly string[]> = T[number];

export interface LogoSpec {
  layout: OneOf<typeof LOGO_LAYOUTS>; symbol: OneOf<typeof LOGO_SYMBOLS>; shape: OneOf<typeof LOGO_SHAPES>; font: OneOf<typeof LOGO_FONTS>;
  weight: 400 | 600 | 700; upper: boolean; spacing: number; text: string; tagline: string; mark: Role; word: Role; detail: Role;
  /** symbol "custom": the AI's own symbol, plain shapes only in a 100 x 100 box, rebuilt by cleanSymbolSvg (never used as given). */
  svg?: string;
}
export interface Line { role: OneOf<typeof LINE_ROLES>; size: OneOf<typeof SIZES>; bold: boolean; colour: Role; upper: boolean }
export interface PartSpec {
  layout: string; lines: Line[]; align: "left" | "centre" | "right"; accent: OneOf<typeof ACCENTS>; accentColour: Role;
  spacing: OneOf<typeof SPACINGS>; logo: { show: boolean; height: number }; tagline: string;
}
export interface LetterheadSpec { header: PartSpec; footer: PartSpec; laterHeader: "same" | "compact" | "none"; margins: OneOf<typeof SPACINGS> }
export interface WordingSection { heading: string; paragraphs: string[]; bullets: string[]; table: string[][]; signatures: string[] }
export interface WordingSpec { title: string; sections: WordingSection[]; variables: string[]; tone: string }
export interface TemplateSpec extends WordingSpec { subject: string; clauses: string[]; letterhead: "linked" | "none" }
export interface FontSpec { family: OneOf<typeof FONT_CHOICES>; fallback: string; headingSize: number; bodySize: number }
export interface PageSpec { margins: { top: number; right: number; bottom: number; left: number }; orientation: "portrait" | "landscape"; firstOnly: boolean; numbering: boolean }
export type DesignSpec = LogoSpec | PartSpec | LetterheadSpec | WordingSpec | TemplateSpec | FontSpec | PageSpec | Record<string, never>;
export interface DesignOption { name: string; why: string; palette: Palette; spec: DesignSpec }

/** The organisation's public details (never a person's). */
export interface PublicBrand { name: string; legalName: string; rto: string; cricos: string; abn: string; address: string; phone: string; email: string; website: string }

/* ------------------------------------------------------------------ checking what the AI sends */
const str = (v: unknown, max: number) => (typeof v === "string" ? v.replace(/[<>]/g, "").replace(/\s+/g, " ").trim().slice(0, max) : "");
const one = <T extends readonly string[]>(list: T, v: unknown, d: T[number]): T[number] => ((list as readonly unknown[]).includes(v) ? v as T[number] : d);
const role = (v: unknown, d: Role): Role => (isRole(v) ? v : d);
const num = (v: unknown, lo: number, hi: number, d: number) => { const n = Number(v); return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };
const list = (v: unknown, max: number, len: number) => (Array.isArray(v) ? v.map((x) => str(x, len)).filter(Boolean).slice(0, max) : []);

function checkLines(v: unknown, d: Line[], page: boolean): Line[] {
  const lines = (Array.isArray(v) ? v : []).flatMap((x) => {
    const l = x as Record<string, unknown>;
    const r = one(LINE_ROLES, l?.role, "name");
    if (!(LINE_ROLES as readonly unknown[]).includes(l?.role) || (r === "page" && !page)) return [];
    return [{ role: r, size: one(SIZES, l.size, "s"), bold: l.bold === true, colour: role(l.colour, r === "name" ? "heading" : "muted"), upper: l.upper === true }];
  }).filter((l, i, all) => all.findIndex((m) => m.role === l.role) === i).slice(0, 7);
  return lines.length ? lines : d;
}
const HEADER_LINES: Line[] = [{ role: "name", size: "l", bold: true, colour: "heading", upper: false }, { role: "codes", size: "xs", bold: false, colour: "muted", upper: false }, { role: "contact", size: "xs", bold: false, colour: "muted", upper: false }];
const FOOTER_LINES: Line[] = [{ role: "legal", size: "xs", bold: false, colour: "muted", upper: false }, { role: "codes", size: "xs", bold: false, colour: "muted", upper: false }, { role: "page", size: "xs", bold: false, colour: "muted", upper: false }];

export function checkPart(v: unknown, part: "header" | "footer"): PartSpec {
  const s = (v ?? {}) as Record<string, unknown>;
  const logo = (s.logo ?? {}) as Record<string, unknown>;
  return {
    layout: part === "header" ? one(HEADER_LAYOUTS, s.layout, "logo_left") : one(FOOTER_LAYOUTS, s.layout, "two_column"),
    lines: checkLines(s.lines, part === "header" ? HEADER_LINES : FOOTER_LINES, part === "footer"),
    align: s.align === "centre" || s.align === "right" ? s.align : "left",
    accent: one(ACCENTS, s.accent, "rule"), accentColour: role(s.accentColour, "accent"), spacing: one(SPACINGS, s.spacing, "normal"),
    // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): a header logo is 8 to 30 mm tall; no configurable value.
    logo: { show: part === "header" ? logo.show !== false : logo.show === true, height: num(logo.height, 8, 30, 16) }, tagline: str(s.tagline, 90),
  };
}
export function checkSpec(kind: DesignKind, v: unknown, brand: PublicBrand): DesignSpec {
  const s = (v ?? {}) as Record<string, unknown>;
  switch (kind) {
    case "logo": {
      // a "custom" symbol without a usable drawing falls back to initials
      const svg = cleanSymbolSvg(s.svg);
      const symbol = one(LOGO_SYMBOLS, s.symbol, "initials");
      return {
      layout: one(LOGO_LAYOUTS, s.layout, "symbol_left"), symbol: symbol === "custom" && !svg ? "initials" : symbol, shape: one(LOGO_SHAPES, s.shape, "circle"),
      font: one(LOGO_FONTS, s.font, "Arial"), weight: s.weight === 400 || s.weight === 600 ? s.weight : 700, upper: s.upper === true,
      spacing: num(s.spacing, 0, 0.3, 0.02),
      // the name on a logo is the organisation's own (or a shorter form of it); never another organisation's
      text: (() => { const t = str(s.text, 60); return t && brand.name && sameOrg(t, brand) ? t : brand.name || t || "Organisation"; })(),
      tagline: str(s.tagline, 60), mark: role(s.mark, "primary"), word: role(s.word, "heading"), detail: role(s.detail, "accent"),
      ...(svg && symbol === "custom" ? { svg } : {}),
    };
    }
    case "header": case "footer": return checkPart(s, kind);
    case "letterhead": return { header: checkPart(s.header, "header"), footer: checkPart(s.footer, "footer"), laterHeader: s.laterHeader === "compact" || s.laterHeader === "none" ? s.laterHeader : "same", margins: one(SPACINGS, s.margins, "normal") };
    case "font": return { family: one(FONT_CHOICES, s.family, "Arimo"), fallback: /serif|georgia|merriweather/i.test(String(s.family)) && !/sans/i.test(String(s.family)) ? "Georgia, serif" : "Arial, sans-serif", headingSize: num(s.headingSize, 12, 24, 16), bodySize: num(s.bodySize, 9, 12, 10) };
    case "page_layout": {
      const m = (s.margins ?? {}) as Record<string, unknown>;
      // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): page margins are 10 to 35 mm; no configurable value.
      return { margins: { top: num(m.top, 10, 35, 20), right: num(m.right, 10, 35, 18), bottom: num(m.bottom, 10, 35, 20), left: num(m.left, 10, 35, 18) }, orientation: s.orientation === "landscape" ? "landscape" : "portrait", firstOnly: s.firstOnly === true, numbering: s.numbering !== false };
    }
    case "wording": case "template": {
      const sections = (Array.isArray(s.sections) ? s.sections : []).slice(0, 24).map((x) => {
        const y = (x ?? {}) as Record<string, unknown>;
        const table = (Array.isArray(y.table) ? y.table : []).slice(0, 30).map((row) => list(row, 6, 300)).filter((row) => row.length);
        return { heading: str(y.heading, 120), paragraphs: list(y.paragraphs, 12, 1500), bullets: list(y.bullets, 20, 400), table, signatures: list(y.signatures, 4, 60) };
      }).filter((x) => x.heading || x.paragraphs.length || x.bullets.length || x.table.length || x.signatures.length);
      const all = JSON.stringify(sections);
      const variables = [...new Set([...all.matchAll(/\{\{\s*([a-z][a-z0-9_.]{0,60})\s*\}\}/g)].map((m) => m[1]))];
      const w: WordingSpec = { title: str(s.title, 120), sections, variables, tone: str(s.tone, 40) };
      return kind === "template" ? { ...w, subject: str(s.subject, 160), clauses: list(s.clauses, 10, 80), letterhead: s.letterhead === "none" ? "none" : "linked" } : w;
    }
    default: return {};
  }
}
const sameOrg = (t: string, b: PublicBrand) => {
  const w = (x: string) => x.toLowerCase().replace(/[^a-z0-9 ]/g, "").split(/\s+/).filter(Boolean);
  const own = new Set([...w(b.name), ...w(b.legalName)]);
  const ini = w(b.name).map((x) => x[0]).join("");
  return w(t).every((x) => own.has(x) || x === ini);
};

/* ------------------------------------------------------------------ drawing: header, footer, letterhead */
const esc = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): print sizes of header and footer lines (points); no configurable value.
const PT: Record<OneOf<typeof SIZES>, number> = { xl: 18, l: 14, m: 11, s: 9, xs: 7.5 };
/** Where the letterhead's logo goes in a header (replaced by the logo picture when a document is made, removed when there is none). */
export const LOGO_TOKEN = "[[LOGO]]";
/** The page number as Studio documents print it (filled by the PDF engine; printed once, in the footer). */
export const PAGE_TEXT = "Page {{page.number}} of {{page.total}}";

function lineText(l: Line, b: PublicBrand, tagline: string): string {
  switch (l.role) {
    case "name": return b.name;
    case "legal": return b.legalName && b.legalName !== b.name ? b.legalName : b.name;
    case "tagline": return tagline;
    case "codes": return [b.rto && `RTO ${b.rto}`, b.cricos && `CRICOS ${b.cricos}`].filter(Boolean).join("  |  ");
    case "abn": return b.abn ? `ABN ${b.abn}` : "";
    case "address": return b.address;
    case "contact": return [b.phone, b.email].filter(Boolean).join("  |  ");
    case "web": return b.website.replace(/^https?:\/\//, "").replace(/\/$/, "");
    case "page": return PAGE_TEXT;
  }
}
function linesHtml(s: PartSpec, p: Palette, b: PublicBrand, align: string, colourOn?: string): string {
  return s.lines.map((l) => {
    const t = lineText(l, b, s.tagline);
    if (!t) return "";
    const colour = colourOn ?? p[l.colour];
    return `<p style="text-align:${align};margin:0"><span style="font-size:${PT[l.size]}pt;color:${colour}">${l.bold ? "<strong>" : ""}${esc(l.upper ? t.toUpperCase() : t)}${l.bold ? "</strong>" : ""}</span></p>`;
  }).join("");
}
const cell = (inner: string, css: string) => `<td style="border:none;${css}">${inner}</td>`;
// no gaps between cells (a coloured band stays one piece)
const row = (cells: string) => `<table style="width:100%;border:none;border-collapse:collapse" cellspacing="0" cellpadding="0"><tr>${cells}</tr></table>`;
function accentHtml(a: PartSpec["accent"], colour: string): string {
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): accent line thicknesses; no configurable value.
  const bar = (pt: number) => row(cell("&nbsp;", `background-color:${colour};font-size:${pt}pt;padding:0`));
  if (a === "rule") return bar(1);
  if (a === "thick_rule") return bar(3);
  if (a === "double_rule") return bar(1.5) + `<p style="margin:0"><span style="font-size:2pt">&nbsp;</span></p>` + bar(0.75);
  return "";
}
const ALIGN = { left: "left", centre: "center", right: "right" } as const;
const PAD = { compact: "2pt", normal: "5pt", airy: "9pt" } as const;

/**
 * A header drawn from its design: a table the PDF engine prints. With `logo` (an <img> made by the caller) the logo sits in the design's
 * place; without it (Studio headers: the letterhead prints its own linked logo) the layout is drawn without a logo cell.
 */
export function renderHeader(s: PartSpec, p: Palette, b: PublicBrand, logoImg: string | null = null): string {
  const show = s.logo.show && Boolean(logoImg);
  const logo = show ? `<p style="margin:0">${LOGO_TOKEN}</p>` : "";
  const pad = PAD[s.spacing];
  let body: string;
  switch (s.layout) {
    case "logo_right": body = row(cell(linesHtml(s, p, b, "left"), `vertical-align:middle;padding:${pad}`) + (logo ? cell(logo, `width:32%;text-align:right;vertical-align:middle;padding:${pad}`) : "")); break;
    case "logo_centre": body = (logo ? `<p style="text-align:center;margin:0">${LOGO_TOKEN}</p>` : "") + linesHtml(s, p, b, "center"); break;
    case "band": { const fill = p.primary, on = onFill(fill, p); body = row((logo ? cell(logo, `width:26%;background-color:${fill};vertical-align:middle;padding:${pad}`) : "") + cell(linesHtml(s, p, b, logo ? "right" : "center", on), `background-color:${fill};vertical-align:middle;padding:${pad}`)); break; }
    case "split_codes": {
      const main = { ...s, lines: s.lines.filter((l) => l.role === "name" || l.role === "tagline" || l.role === "legal") };
      const side = { ...s, lines: s.lines.filter((l) => !main.lines.includes(l)) };
      body = row((logo ? cell(logo, `width:22%;vertical-align:middle;padding:${pad}`) : "") + cell(linesHtml(main, p, b, "left"), `vertical-align:middle;padding:${pad}`) + cell(linesHtml(side, p, b, "right"), `width:30%;vertical-align:middle;padding:${pad}`));
      break;
    }
    case "minimal": body = row((logo ? cell(logo, `width:30%;vertical-align:bottom;padding:${pad}`) : "") + cell(linesHtml({ ...s, lines: s.lines.slice(0, 2) }, p, b, "right"), `vertical-align:bottom;padding:${pad}`)); break;
    default: body = row((logo ? cell(logo, `width:32%;vertical-align:middle;padding:${pad}`) : "") + cell(linesHtml(s, p, b, logo ? "right" : ALIGN[s.align]), `vertical-align:middle;padding:${pad}`));
  }
  if (s.accent === "side_bar") body = row(cell("&nbsp;", `width:1.5%;background-color:${p[s.accentColour]};padding:0`) + cell(body, "padding:0 0 0 6pt"));
  const out = body + (s.layout === "band" ? "" : accentHtml(s.accent, p[s.accentColour]));
  return logoImg ? out.split(LOGO_TOKEN).join(logoImg) : out;
}
/** A footer drawn from its design; the page number (if any) is printed here only. */
export function renderFooter(s: PartSpec, p: Palette, b: PublicBrand): string {
  const pad = PAD[s.spacing];
  const lines = s.lines;
  const top = s.accent === "band" ? "" : accentHtml(s.accent === "side_bar" ? "rule" : s.accent, p[s.accentColour]);
  let body: string;
  switch (s.layout) {
    case "single_line": {
      const text = lines.map((l) => lineText(l, b, s.tagline)).filter(Boolean).join("   ·   ");
      body = `<p style="text-align:${ALIGN[s.align]};margin:0"><span style="font-size:${PT.xs}pt;color:${p.muted}">${esc(text)}</span></p>`;
      break;
    }
    case "three_column": {
      const third = Math.ceil(lines.length / 3);
      const cols = [lines.slice(0, third), lines.slice(third, third * 2), lines.slice(third * 2)];
      body = row(cols.map((c, i) => cell(linesHtml({ ...s, lines: c }, p, b, ["left", "center", "right"][i]), `width:33%;vertical-align:top;padding:${pad}`)).join(""));
      break;
    }
    case "centred": body = linesHtml(s, p, b, "center"); break;
    case "band": { const fill = p.primary, on = onFill(fill, p); body = row(cell(linesHtml(s, p, b, "center", on), `background-color:${fill};padding:${pad}`)); break; }
    default: {
      const page = lines.filter((l) => l.role === "page" || l.role === "web");
      const rest = lines.filter((l) => !page.includes(l));
      body = row(cell(linesHtml({ ...s, lines: rest }, p, b, "left"), `vertical-align:top;padding:${pad}`) + cell(linesHtml({ ...s, lines: page }, p, b, "right"), `width:34%;vertical-align:top;padding:${pad}`));
    }
  }
  return top + body;
}
/** A letterhead's header, later-page header and footer. */
export function renderLetterhead(s: LetterheadSpec, p: Palette, b: PublicBrand, logoImg: string | null = null): { header: string; headerLater: string; footer: string } {
  const header = renderHeader(s.header, p, b, logoImg);
  const compact: PartSpec = { ...s.header, layout: "minimal", lines: s.header.lines.filter((l) => l.role === "name").map((l) => ({ ...l, size: "s" })), logo: { ...s.header.logo, height: Math.min(s.header.logo.height, 10) } };
  return { header, headerLater: s.laterHeader === "same" ? header : s.laterHeader === "compact" ? renderHeader(compact, p, b, logoImg) : "", footer: renderFooter(s.footer, p, b) };
}

/* ------------------------------------------------------------------ drawing: wording and templates */
/** Plain wording as safe HTML ({{variables}} kept). Nothing the AI sends is used as HTML. */
export function renderWording(s: WordingSpec, p: Palette, withTitle = true): string {
  const h = (t: string, tag: "h2" | "h3") => `<${tag}><span style="color:${p.heading}">${esc(t)}</span></${tag}>`;
  const out: string[] = [];
  if (withTitle && s.title) out.push(h(s.title, "h2"));
  for (const sec of s.sections) {
    if (sec.heading) out.push(h(sec.heading, "h3"));
    for (const para of sec.paragraphs) out.push(`<p>${esc(para)}</p>`);
    if (sec.bullets.length) out.push(`<ul>${sec.bullets.map((x) => `<li>${esc(x)}</li>`).join("")}</ul>`);
    if (sec.table.length) out.push(`<table style="width:100%">${sec.table.map((r, i) => `<tr>${r.map((c) => (i === 0 && sec.table.length > 1 ? `<td style="background-color:${shade(p.primary, 1.85)}"><strong>${esc(c)}</strong></td>` : `<td>${esc(c)}</td>`)).join("")}</tr>`).join("")}</table>`);
    if (sec.signatures.length) out.push(`<table style="width:100%;border:none"><tr>${sec.signatures.map((who) => cell(`<p><strong>${esc(who)}</strong></p><p>Signature: ______________________</p><p>Name: ______________________</p><p>Date: ____ / ____ / ______</p>`, "vertical-align:top;padding:4pt")).join("")}</tr></table>`);
  }
  return out.join("");
}

/* ------------------------------------------------------------------ drawing: logos (SVG, drawn by the browser into a PNG) */
const SYMBOL: Record<Exclude<OneOf<typeof LOGO_SYMBOLS>, "none" | "initials" | "custom">, string> = {
  book: "M-34 -22 C-20 -28 -8 -26 0 -18 C8 -26 20 -28 34 -22 L34 24 C20 18 8 20 0 28 C-8 20 -20 18 -34 24 Z M0 -18 L0 28",
  cap: "M0 -26 L40 -8 L0 10 L-40 -8 Z M-24 0 L-24 18 C-12 28 12 28 24 18 L24 0 M34 -6 L34 16",
  leaf: "M0 30 C-30 10 -26 -22 0 -32 C26 -22 30 10 0 30 Z M0 30 L0 -24",
  star: "M0 -32 L9 -10 L32 -10 L13 4 L20 28 L0 14 L-20 28 L-13 4 L-32 -10 L-9 -10 Z",
  arrow: "M-30 20 L0 -28 L30 20 L14 20 L0 -2 L-14 20 Z",
  globe: "M0 -30 A30 30 0 1 0 0.01 -30 Z M-30 0 L30 0 M0 -30 C-16 -12 -16 12 0 30 C16 12 16 -12 0 -30",
  shield: "M0 -30 L26 -20 L26 4 C26 18 14 26 0 32 C-14 26 -26 18 -26 4 L-26 -20 Z",
  spark: "M0 -32 L6 -6 L32 0 L6 6 L0 32 L-6 6 L-32 0 L-6 -6 Z",
  tower: "M-18 30 L-12 -14 L-20 -14 L0 -32 L20 -14 L12 -14 L18 30 Z M-6 30 L-6 12 L6 12 L6 30",
  wave: "M-34 4 C-22 -10 -10 -10 0 4 C10 18 22 18 34 4 M-34 -10 C-22 -24 -10 -24 0 -10 C10 4 22 4 34 -10",
};
const SHAPE: Record<Exclude<OneOf<typeof LOGO_SHAPES>, "none">, string> = {
  circle: "M0 -46 A46 46 0 1 0 0.01 -46 Z", square: "M-44 -44 H44 V44 H-44 Z", rounded: "M-32 -44 H32 Q44 -44 44 -32 V32 Q44 44 32 44 H-32 Q-44 44 -44 32 V-32 Q-44 -44 -32 -44 Z",
  shield: "M0 -48 L42 -32 L42 6 C42 28 22 42 0 50 C-22 42 -42 28 -42 6 L-42 -32 Z", hexagon: "M0 -48 L42 -24 L42 24 L0 48 L-42 24 L-42 -24 Z", diamond: "M0 -50 L50 0 L0 50 L-50 0 Z",
};
export const initialsOf = (name: string) => name.split(/\s+/).filter((w) => /^[A-Za-z]/.test(w) && !/^(of|and|the|pty|ltd|for)$/i.test(w)).slice(0, 4).map((w) => w[0].toUpperCase()).join("") || "LOGO";

/* ------------------------------------------------------------------ the AI's own logo symbol, rebuilt from plain shapes */
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): what an AI-drawn logo symbol may contain (plain shapes, no text, links or scripts); no configurable value.
const SVG_TAGS = new Set(["g", "path", "rect", "circle", "ellipse", "polygon", "polyline", "line"]);
const NUM = /^-?\d{1,4}(\.\d{1,3})?$/;
const SVG_ATTRS: Record<string, (v: string) => boolean> = {
  d: (v) => v.length <= 6000 && /^[MmLlHhVvCcSsQqTtAaZz0-9.,\s-]+$/.test(v),
  points: (v) => v.length <= 3000 && /^[0-9.,\s-]+$/.test(v),
  transform: (v) => v.length <= 200 && /^((translate|scale|rotate)\(\s*-?[\d.]+(\s*[,\s]\s*-?[\d.]+){0,2}\s*\)\s*)+$/.test(v),
  fill: (v) => v === "none" || isRole(v) || isHex(v), stroke: (v) => v === "none" || isRole(v) || isHex(v),
  "stroke-linecap": (v) => /^(butt|round|square)$/.test(v), "stroke-linejoin": (v) => /^(miter|round|bevel)$/.test(v), "fill-rule": (v) => /^(nonzero|evenodd)$/.test(v),
  ...Object.fromEntries(["x", "y", "width", "height", "cx", "cy", "r", "rx", "ry", "x1", "y1", "x2", "y2", "stroke-width", "opacity", "fill-opacity", "stroke-opacity"].map((a) => [a, (v: string) => NUM.test(v)])),
};
/** The AI's symbol rebuilt tag by tag from an allow-list (plain shapes in a 100 x 100 box); anything else is dropped. Null when nothing is left. */
export function cleanSymbolSvg(v: unknown): string | null {
  if (typeof v !== "string" || !v.trim() || v.length > 40_000) return null;
  const out: string[] = [];
  let depth = 0, shapes = 0;
  for (const m of v.matchAll(/<\s*(\/?)\s*([a-zA-Z]+)([^<>]*?)(\/?)\s*>/g)) {
    const [, close, rawTag, attrs, self] = m;
    const tag = rawTag.toLowerCase();
    if (!SVG_TAGS.has(tag)) continue;
    if (close) { if (tag === "g" && depth > 0) { out.push("</g>"); depth--; } continue; }
    // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): an AI symbol has at most 80 shapes; no configurable value.
    if (++shapes > 80) break;
    const kept = [...attrs.matchAll(/([a-zA-Z-]+)\s*=\s*"([^"]*)"/g)].map(([, a, val]) => [a.toLowerCase(), val.trim()] as const)
      .filter(([a, val]) => SVG_ATTRS[a]?.(val)).map(([a, val]) => `${a}="${val}"`);
    if (tag === "g") { if (self) continue; out.push(`<g ${kept.join(" ")}>`); depth++; }
    else out.push(`<${tag} ${kept.join(" ")}/>`);
  }
  while (depth-- > 0) out.push("</g>");
  const svg = out.join("");
  return /<(path|rect|circle|ellipse|polygon|polyline|line) /.test(svg) ? svg : null;
}

/** The mark (symbol in its shape) centred on 0,0 within ±50, as SVG markup made only by this file. */
function markSvg(s: LogoSpec, p: Palette, ini: string): string {
  const fill = p[s.mark], on = onFill(fill, p);
  const shape = s.shape === "none" ? "" : `<path d="${SHAPE[s.shape]}" fill="${fill}"/>`;
  const ink = s.shape === "none" ? fill : on;
  if (s.symbol === "custom" && s.svg) {
    // the AI's own symbol: colour roles become colours (on a filled shape, the shape's colour becomes the readable one on it)
    // (in a split logo the mark sits on a coloured block: then it is drawn in one readable colour)
    const colour = (r: string) => (r === "none" ? "none" : s.mark === "background" ? fill : isRole(r) ? (s.shape !== "none" && p[r] === fill ? on : p[r]) : r);
    const drawn = s.svg.replace(/(fill|stroke)="([^"]+)"/g, (_m, a: string, v: string) => `${a}="${colour(v)}"`);
    // the AI's own symbol is the whole mark: drawn full size; when a frame is chosen it sits inside the frame, smaller
    return shape ? `${shape}<g transform="scale(0.6) translate(-50 -50)">${drawn}</g>` : `<g transform="translate(-50 -50)">${drawn}</g>`;
  }
  const sym = s.symbol === "none" || s.symbol === "custom" ? "" : s.symbol === "initials"
    ? `<text x="0" y="0" text-anchor="middle" dominant-baseline="central" font-family="${esc(s.font)}" font-weight="700" font-size="${ini.length > 2 ? 28 : 40}" fill="${ink}">${esc(ini)}</text>`
    : `<path d="${SYMBOL[s.symbol]}" fill="${s.symbol === "globe" || s.symbol === "wave" || s.symbol === "cap" ? "none" : ink}" stroke="${ink}" stroke-width="${s.symbol === "globe" || s.symbol === "wave" || s.symbol === "cap" ? 5 : 1}" stroke-linejoin="round"/>`;
  return shape + sym;
}
/** A logo as a stand-alone SVG (width x height); the browser draws it into a PNG to save it as a logo picture. */
export function renderLogoSvg(s: LogoSpec, p: Palette): { svg: string; width: number; height: number } {
  // LOGO-WORDING (owner 2026-12-28): "|" in the name is a line break the admin chose (one line where a layout has one line)
  const ini = initialsOf(s.text.replace(/\s*\|\s*/g, " "));
  const word = s.upper ? s.text.toUpperCase() : s.text;
  const flat = word.replace(/\s*\|\s*/g, " ");
  const ls = `letter-spacing="${(s.spacing * 40).toFixed(1)}"`;
  const font = `font-family="${esc(s.font)}, Arial, sans-serif"`;
  const tag = s.tagline ? (s.upper ? s.tagline.toUpperCase() : s.tagline) : "";
  const wrap = (w: number, h: number, inner: string) => ({ svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${w}" height="${h}" viewBox="0 0 ${w} ${h}">${inner}</svg>`, width: w, height: h });
  // the name always fits: average letter width about 0.6 of the size (0.7 in capitals), plus the letter spacing
  const ls0 = s.spacing * 40, wide = s.upper ? 0.7 : 0.6;
  const fit = (t: string, max: number, size: number) => Math.max(12, Math.min(size, Math.floor((max / Math.max(1, t.length) - ls0) / wide)));
  // a long name is set on two lines in stacked layouts
  const twoLines = (t: string): string[] => {
    if (t.includes("|")) return t.split("|").map((x) => x.trim()).filter(Boolean).slice(0, 3);
    const w = t.split(" ");
    if (t.length <= 22 || w.length < 2) return [t];
    let best = 1, diff = Infinity;
    for (let i = 1; i < w.length; i++) { const d = Math.abs(w.slice(0, i).join(" ").length - w.slice(i).join(" ").length); if (d < diff) { diff = d; best = i; } }
    return [w.slice(0, best).join(" "), w.slice(best).join(" ")];
  };
  const text = (x: number, y: number, t: string, size: number, colour: string, weight: number, anchor = "start") => `<text x="${x}" y="${y}" text-anchor="${anchor}" dominant-baseline="central" ${font} ${ls} font-weight="${weight}" font-size="${size}" fill="${colour}">${esc(t)}</text>`;
  switch (s.layout) {
    case "symbol_above": case "emblem": case "badge": {
      const lines = twoLines(word);
      const size = fit(lines.reduce((a, b) => (b.length > a.length ? b : a), ""), 560, 52);
      const markH = s.layout === "badge" ? 190 : s.layout === "emblem" ? 160 : 140;
      const top = 20 + markH / 2;
      let y = 20 + markH + 30 + size / 2;
      const name = lines.map((l) => { const t = text(300, y, l, size, p[s.word], s.weight, "middle"); y += size * 1.15; return t; }).join("");
      const tagLine = tag ? text(300, y + 6, tag, Math.min(22, fit(tag, 540, 22)), p[s.detail], 400, "middle") : "";
      const sym = { ...s, symbol: s.layout === "badge" && s.symbol === "none" ? "initials" as const : s.symbol };
      return wrap(600, Math.round(y + (tag ? 40 : 10)), `<g transform="translate(300 ${top}) scale(${markH / 100})">${markSvg(sym, p, ini)}</g>` + name + tagLine);
    }
    case "monogram": return wrap(300, 300, `<g transform="translate(150 150) scale(2.9)">${markSvg({ ...s, symbol: "initials", shape: s.shape === "none" ? "circle" : s.shape }, p, ini)}</g>`);
    case "wordmark": case "wordmark_rule": {
      const size = fit(flat, 1100, 92);
      const inner = text(20, 80, flat, size, p[s.word], s.weight) + (s.layout === "wordmark_rule" ? `<rect x="20" y="${80 + size * 0.62}" width="${Math.min(1100, flat.length * size * 0.58)}" height="8" fill="${p[s.detail]}"/>` : "") + (tag ? text(22, 80 + size * 0.62 + 40, tag, 26, p.muted, 400) : "");
      return wrap(1200, tag ? 230 : 180, inner);
    }
    // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-LOGOS): how a logo is laid out; no configurable value.
    case "split": default: {
      // mark on the left, the name beside it (two lines when long), the picture as wide as the name needs
      const lines = twoLines(word);
      const longest = lines.reduce((a, b) => (b.length > a.length ? b : a), "");
      const size = fit(longest, 760, 76);
      const x = s.layout === "split" ? 300 : 240;
      const total = lines.length * size * 1.15 + (tag ? 40 : 0);
      const h = Math.max(220, Math.round(total + 60));
      let y = h / 2 - total / 2 + size * 0.55;
      const name = lines.map((l) => { const t = text(x, y, l, size, p[s.word], s.weight); y += size * 1.15; return t; }).join("");
      const tagLine = tag ? text(x + 2, y + 4, tag, Math.min(26, fit(tag, 760, 26)), p[s.detail], 400) : "";
      const width = Math.round(x + Math.max(longest.length * (wide * size + ls0), tag.length * (0.6 * 26 + ls0)) + 40);
      const mark = s.layout === "split"
        ? `<rect x="0" y="0" width="260" height="${h}" fill="${p[s.mark]}"/><g transform="translate(130 ${h / 2}) scale(1.6)">${markSvg({ ...s, shape: "none", mark: "background" }, { ...p, background: onFill(p[s.mark], p) }, ini)}</g>`
        : `<g transform="translate(110 ${h / 2}) scale(1.9)">${markSvg(s, p, ini)}</g>`;
      return wrap(Math.max(600, width), h, mark + name + tagLine);
    }
  }
}

/* ------------------------------------------------------------------ asking the AI */
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): an AI request makes three to five options; no configurable value.
export const MIN_OPTIONS = 3, MAX_OPTIONS = 5;
export interface DesignRequest {
  kind: DesignKind; component: string; answers: Record<string, string>; instruction: string; count: number;
  brand: PublicBrand; palette: Palette | null; previous: DesignOption | null; existing: string;
  /** The conversation so far (the admin's messages and the designer's replies), oldest first. */
  chat?: Array<{ role: "admin" | "designer"; text: string }>;
  /** A picture of a design idea the admin uploaded (sent to the AI alongside this text). */
  picture?: boolean;
}
const SHAPES_TEXT: Record<DesignKind, string> = {
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): prompt or display wording; no configurable value.
  logo: `spec: {"layout": one of ${JSON.stringify(LOGO_LAYOUTS)}, "symbol": one of ${JSON.stringify(LOGO_SYMBOLS)}, "shape": one of ${JSON.stringify(LOGO_SHAPES)}, "font": one of ${JSON.stringify(LOGO_FONTS)}, "weight": 400|600|700, "upper": true|false, "spacing": 0 to 0.3 (letter spacing), "text": the organisation's name or a shorter form of it, "tagline": short or "", "mark"/"word"/"detail": colour roles, "svg": with symbol "custom", your own symbol drawn as plain SVG shapes (path, rect, circle, ellipse, polygon, polyline, line, g; attributes d, points, x, y, width, height, cx, cy, r, rx, ry, x1, y1, x2, y2, transform, fill, stroke, stroke-width, opacity, stroke-linecap, stroke-linejoin, fill-rule) inside a 0-100 by 0-100 box, centred, with fill / stroke as colour role names (e.g. "primary", "accent") or "none"; no text, no images, no links}. Prefer "custom" symbols (then set "shape": "none"; draw any frame yourself only if it is part of the idea): a distinctive, bold, simple geometric mark that fills most of the 100 x 100 box, at most 12 shapes, strokes at least 6 wide, no tiny details, and still reads at 16 px (an abstract skyline, a rising path, an open book becoming a building, etc.), like a professional brand mark, not clip art.`,
  palette: `spec: {} (the palette itself is the design; give it a "name" that describes the mood)`,
  font: `spec: {"family": one of ${JSON.stringify(FONT_CHOICES)}, "headingSize": 12-24, "bodySize": 9-12}`,
  page_layout: `spec: {"margins": {"top","right","bottom","left"} in mm 10-35, "orientation": "portrait"|"landscape", "firstOnly": true when the letterhead prints on the first page only, "numbering": true|false}`,
  header: `spec: {"layout": one of ${JSON.stringify(HEADER_LAYOUTS)}, "lines": [{"role": one of ${JSON.stringify(LINE_ROLES.filter((r) => r !== "page"))}, "size": one of ${JSON.stringify(SIZES)}, "bold": bool, "colour": role, "upper": bool}], "align": "left"|"centre"|"right", "accent": one of ${JSON.stringify(ACCENTS)}, "accentColour": role, "spacing": one of ${JSON.stringify(SPACINGS)}, "logo": {"show": bool, "height": mm 8-30}, "tagline": short or ""}`,
  footer: `spec: like a header, "layout": one of ${JSON.stringify(FOOTER_LAYOUTS)}, line roles may include "page" (page numbering, printed once, here only)`,
  letterhead: `spec: {"header": <header spec>, "footer": <footer spec>, "laterHeader": "same"|"compact"|"none", "margins": one of ${JSON.stringify(SPACINGS)}}`,
  wording: `spec: {"title": "...", "tone": "...", "sections": [{"heading": "...", "paragraphs": ["plain text"], "bullets": ["plain text"], "table": [["cell", "cell"]], "signatures": ["who signs"]}]}`,
  template: `spec: {"title": "...", "subject": "email subject or ''", "tone": "...", "letterhead": "linked"|"none", "clauses": ["names of library clauses or policies to include"], "sections": [as for wording]}`,
};
/** The question to the AI. Only the organisation's public details, the admin's answers and instructions, and a previous option go in. */
export function designPrompt(r: DesignRequest): string {
  const b = r.brand;
  const brandFacts = [`name: ${b.name}`, b.legalName && `legal name: ${b.legalName}`, b.rto && `RTO ${b.rto}`, b.cricos && `CRICOS ${b.cricos}`, b.website && `website: ${b.website}`].filter(Boolean).join("; ");
  const answers = Object.entries(r.answers).filter(([, v]) => v.trim()).filter(([k]) => k !== "Brief").map(([k, v]) => `- ${k}: ${v.trim().slice(0, 400)}`).join("\n");
  const brief = (r.answers.Brief ?? "").trim().slice(0, 1500);
  const visual = !["wording", "template"].includes(r.kind);
  return [
    "You are a senior brand and document designer for an Australian registered training organisation (vocational college). Your work must meet a high corporate and academic standard: clear hierarchy, balanced whitespace, readable type, consistent brand, print-friendly colours on A4.",
    `Organisation (public details): ${brandFacts}.`,
    `Design: a ${r.component.replace(/_/g, " ")}.`,
    // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): prompt or display wording; no configurable value.
    brief ? `The administrator's brief (the most important instruction; follow it closely):\n${brief}` : "",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): what the prompt asks of the AI; no configurable value.
    answers ? `The administrator's quick choices:\n${answers}` : "",
    r.palette ? `Current brand colours (roles): ${JSON.stringify(r.palette)}.` : "",
    r.existing ? `Existing approved wording to start from (keep its meaning; change only what is asked):\n${r.existing.slice(0, 6000)}` : "",
    r.previous ? `Refine this earlier option: ${JSON.stringify({ name: r.previous.name, palette: r.previous.palette, spec: r.previous.spec })}` : "",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): what the prompt asks of the AI; no configurable value.
    r.chat?.length ? `The conversation so far:\n${r.chat.slice(-12).map((m) => `${m.role === "admin" ? "Administrator" : "You"}: ${m.text.slice(0, 600)}`).join("\n")}` : "",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): what the prompt asks of the AI; no configurable value.
    r.picture ? "The administrator attached a picture of a design idea. Study its layout, shapes, proportions, colour use and mood, and design in that spirit for this organisation (do not copy another organisation's name, logo or trademark; use this organisation's own name)." : "",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): what the prompt asks of the AI; no configurable value.
    r.instruction ? `The administrator now asks: ${r.instruction.slice(0, 600)}. Follow it exactly; it overrides earlier answers where they conflict.` : "",
    `Give ${r.count} genuinely different options (layout, mood and colour use differ; not small variations)${r.previous ? ", each applying the instruction to the earlier option in its own way" : ""}.`,
    `Each option: {"name": "2-4 words", "why": "one sentence on the idea", "palette": {${ROLES.map((x) => `"${x}": "#RRGGBB"`).join(", ")}}, ${SHAPES_TEXT[r.kind]}}.`,
    "Colour roles: primary, secondary, accent are brand colours; heading and body are text colours that must read on the background (dark, at least 4.5:1); background is white or near white; border is a light line colour; muted is small print (at least 4.5:1).",
    visual ? "Use the organisation's real details only through the line roles; never write contact details, codes or addresses yourself." : "",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): what the prompt asks of the AI; no configurable value.
    !visual ? "Wording: write it in full and in detail, as an experienced Australian education compliance writer would for this organisation: complete sections with clear headings, numbered points where useful, definitions, the steps and timeframes as the organisation would apply them, responsibilities, and what happens if conditions are not met. Write it in the organisation's favour: protect its interests and discretion (for example, reserve the organisation's right to decide, require things in writing, state the student's obligations clearly, limit liability where reasonable), while staying fair, lawful and in plain English so a student can follow it. Plain Australian English, plain text only (no HTML, no markdown). Details that change per person or document are placeholders in double braces with short snake_case names, e.g. {{student_name}}, {{course_name}}, {{start_date}}. Never invent a real person's details, prices, dates, legal or regulatory obligations; where a policy or clause needs SLIT's approved wording, write [to be confirmed by SLIT] instead of making it up." : "",
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN-CHAT): what the prompt asks of the AI; no configurable value.
    "Return ONLY a JSON object, nothing else: {\"reply\": \"one to three friendly sentences to the administrator saying what you made and what you changed, or one short question if something important is unclear\", \"options\": [the options]}.",
  ].filter(Boolean).join("\n");
}
/** The AI's answer read as checked options (anything unusable is left out). */
export function readDesigns(text: string, kind: DesignKind, brand: PublicBrand, base: Palette): DesignOption[] {
  return readDesignAnswer(text, kind, brand, base).options;
}
/** The AI's answer: its reply to the administrator (plain text) and the checked options. */
export function readDesignAnswer(text: string, kind: DesignKind, brand: PublicBrand, base: Palette): { reply: string; options: DesignOption[] } {
  const raw = text.trim().replace(/^```(?:json)?\s*/i, "").replace(/\s*```$/, "").trim();
  const o = raw.indexOf("{"), a = raw.indexOf("[");
  let parsed: unknown = null;
  const attempt = (from: number, to: number) => { try { return JSON.parse(raw.slice(from, to + 1)); } catch { return null; } };
  if (o >= 0 && (a < 0 || o < a)) parsed = attempt(o, raw.lastIndexOf("}"));
  if (parsed === null && a >= 0) parsed = attempt(a, raw.lastIndexOf("]"));
  const reply = parsed && !Array.isArray(parsed) && typeof (parsed as Record<string, unknown>).reply === "string" ? str((parsed as Record<string, unknown>).reply, 600) : "";
  const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray((parsed as Record<string, unknown>).options) ? (parsed as Record<string, unknown>).options as unknown[] : [];
  return { reply, options: pick(list, kind, brand, base) };
}
function pick(parsed: unknown[], kind: DesignKind, brand: PublicBrand, base: Palette): DesignOption[] {
  return parsed.slice(0, MAX_OPTIONS).flatMap((o) => {
    if (!o || typeof o !== "object") return [];
    const x = o as Record<string, unknown>;
    const spec = checkSpec(kind, x.spec, brand);
    if ((kind === "wording" || kind === "template") && !(spec as WordingSpec).sections.length) return [];
    return [{ name: str(x.name, 40) || "Option", why: str(x.why, 220), palette: fixPalette((x.palette ?? {}) as Record<string, unknown>, base), spec }];
  });
}
/** Problems that would spoil a design on paper (shown before it is used; an empty list is fine). */
export function designProblems(kind: DesignKind, o: DesignOption): string[] {
  const out: string[] = [];
  const p = o.palette;
  if (contrast(p.body, p.background) < 4.5) out.push("Body text is too light to read.");
  if (contrast(p.muted, p.background) < 4.5) out.push("Small print is too light to read.");
  const parts = kind === "letterhead" ? [(o.spec as LetterheadSpec).header, (o.spec as LetterheadSpec).footer] : kind === "header" || kind === "footer" ? [o.spec as PartSpec] : [];
  const pages = parts.flatMap((s) => s.lines).filter((l) => l.role === "page").length;
  // rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): a page number is printed once, in the footer; no configurable value.
  if (pages > 1) out.push("The page number is printed more than once.");
  if (kind === "header" && (o.spec as PartSpec).lines.some((l) => l.role === "page")) out.push("Page numbers belong in the footer.");
  return out;
}
