// STUDIO-DESIGN (owner 2026-12-25: "premium, context-aware AI Design Assistant" for Document Studio): the browser side.
// Pre-fills from Website Settings and published Studio components, asks the AI (document-signing action studio_design), reads the
// design library (public.studio_designs), draws realistic A4 previews from the structured designs, and turns a chosen design into the
// content of the Studio component being edited (a draft: it becomes a version only when the admin checks it in).
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): the AI Design Assistant (questions, options, library, use); display and steps the server enforces.
import { supabase } from "@/pages/admin/lib/supabase";
import { signingAction } from "@/lib/signingApi";
import { studioBrand } from "@/lib/studioAi";
import { byNumber, uploadPicture, DEFAULT_PAGE, type PageSettings, type StudioContent, type StudioItem, type StudioKind, type StudioVersion } from "@/lib/studioApi";
import { keyFrom, newId, tokensOf, type Block, type DataSource, type TemplateContent, type Variable } from "@/lib/studioAssembly";
import { sanitizeRichHtml } from "../../supabase/functions/_shared/rich-html";
import {
  KIND_OF, PAGE_TEXT, ROLES, ROLE_LABEL, designProblems, fixPalette, paletteFrom, renderFooter, renderHeader, renderLetterhead, renderLogoSvg, renderWording,
  type DesignKind, type DesignOption, type FontSpec, type LetterheadSpec, type LogoSpec, type PageSpec, type Palette, type PartSpec, type PublicBrand,
  type TemplateSpec, type WordingSpec,
} from "../../supabase/functions/_shared/studio-design";

export { KIND_OF, ROLES, ROLE_LABEL, designProblems, fixPalette, paletteFrom };
export type { DesignKind, DesignOption, Palette, PublicBrand };

export interface Kept extends DesignOption {
  id: string; conversation: string; round: number; design_kind: DesignKind; component_kind: string; answers: Record<string, string>; instruction: string;
  source: "ai" | "edit" | "copy"; provider: string; model: string; based_on: string | null; favourite: boolean; archived: boolean;
  status: "candidate" | "used"; used_item: string | null; used_version: string | null; created_by: string | null; created_at: string;
}

/** The design kind a Studio component kind uses (pictures other than logos and signatures have none). */
export const designKindOf = (k: StudioKind): DesignKind | null => KIND_OF[k] ?? null;

/** The organisation's public details and logo (Website Settings); never a person's details. */
export async function brandNow(): Promise<{ brand: PublicBrand; logo: string | null; colours: string[]; fonts: string[] }> {
  const b = await studioBrand();
  return {
    brand: { name: b.name, legalName: b.legalName, rto: b.rto, cricos: b.cricos, abn: b.abn, address: b.address, phone: b.phone, email: b.email, website: b.website },
    logo: b.logoSrc, colours: [...b.logoColors, ...b.siteColors].filter((c, i, all) => all.indexOf(c) === i), fonts: b.siteFonts,
  };
}

/** The latest published version of each active component of a kind. */
export function published(kind: StudioKind, items: StudioItem[], versions: StudioVersion[]): Array<{ item: StudioItem; version: StudioVersion }> {
  return items.filter((i) => i.kind === kind && i.status === "active").flatMap((item) => {
    const v = versions.filter((x) => x.item_id === item.id && x.state === "published").sort(byNumber)[0];
    return v ? [{ item, version: v }] : [];
  });
}

/** The brand colours as roles: the latest published Brand colours (by name, else in order), else the website's colours. */
export function paletteNow(items: StudioItem[], versions: StudioVersion[], site: string[]): { palette: Palette; from: string } {
  const set = published("brand_colour", items, versions)[0];
  const list = set && Array.isArray(set.version.content.colours) ? set.version.content.colours : [];
  if (list.length) {
    const named = (re: RegExp) => list.find((c) => re.test(c.name))?.hex;
    const roles: Partial<Record<string, string>> = {};
    for (const r of ROLES) { const hex = named(new RegExp(`^${ROLE_LABEL[r].split(" ")[0]}`, "i")) ?? named(new RegExp(r, "i")); if (hex) roles[r] = hex; }
    const base = paletteFrom(list.map((c) => c.hex));
    return { palette: fixPalette({ ...base, ...roles }, base), from: `${set.item.name} (published)` };
  }
  return { palette: paletteFrom(site), from: site.length ? "your website and logo" : "a standard set" };
}

/** Asks the AI for options (kept in the library by the server). */
export async function askDesigns(args: {
  component: StudioKind; answers: Record<string, string>; instruction?: string; count: number; brand: PublicBrand; palette: Palette | null;
  previous?: DesignOption | null; based_on?: string | null; conversation?: string | null; existing?: string;
  chat?: ChatTurn[]; picture?: string | null;
}): Promise<{ conversation: string; round: number; reply: string; prompt?: string; options: Array<DesignOption & { id: string }>; provider: string; model: string }> {
  return signingAction({ action: "studio_design", ...args, design_kind: designKindOf(args.component) });
}

export interface ChatTurn { role: "admin" | "designer"; text: string }
/** A design-idea picture made small enough to send (longest side 1400 px, JPEG): a data address. Refuses anything that is not a picture. */
// rule-policy: technical studio-design 2026-12-25 owner (STUDIO-DESIGN): a design-idea picture is PNG, JPEG or WebP up to 15 MB, sent at most 1400 px; display only.
export async function ideaPicture(file: File): Promise<string> {
  if (!/^image\/(png|jpeg|webp)$/.test(file.type)) throw new Error("Upload a PNG, JPEG or WebP picture of your design idea.");
  if (file.size > 15 * 1024 * 1024) throw new Error("That picture is larger than 15 MB. Upload a smaller one.");
  const url = URL.createObjectURL(file);
  try {
    const img = await new Promise<HTMLImageElement>((ok, bad) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => bad(new Error("That picture could not be opened.")); i.src = url; });
    const k = Math.min(1, 1400 / Math.max(img.naturalWidth, img.naturalHeight));
    const c = document.createElement("canvas");
    c.width = Math.max(1, Math.round(img.naturalWidth * k)); c.height = Math.max(1, Math.round(img.naturalHeight * k));
    const g = c.getContext("2d");
    if (!g) throw new Error("That picture could not be opened.");
    g.fillStyle = "#ffffff"; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0, c.width, c.height);
    return c.toDataURL("image/jpeg", 0.85);
  } finally { URL.revokeObjectURL(url); }
}

/** The design library (newest first). */
export async function loadLibrary(): Promise<Kept[]> {
  const { data, error } = await supabase.from("studio_designs").select("*").order("created_at", { ascending: false }).limit(500);
  if (error) throw new Error(error.message);
  return (data ?? []) as Kept[];
}
export async function designAction(action: "keep" | "favourite" | "archive" | "rename" | "used", args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const { data, error } = await supabase.rpc("studio_design", { p_action: action, p_args: args });
  if (error) throw new Error(error.message);
  return (data ?? {}) as Record<string, unknown>;
}
/** An edited copy kept as a new design (the original is never changed). */
export const keepEdited = (d: Kept, o: DesignOption, source: "edit" | "copy") => designAction("keep", {
  conversation: d.conversation, design_kind: d.design_kind, component_kind: d.component_kind, answers: d.answers, instruction: d.instruction, source, based_on: d.id,
  provider: "", model: "", options: [{ name: o.name, why: o.why, palette: o.palette, spec: o.spec }],
});

/* ------------------------------------------------------------------ drawing for previews and use */
const logoTag = (src: string | null, mm: number) => (src ? `<img src="${src}" height="${Math.round(mm * 3.2)}">` : null);
/** Header, later-page header, footer and body of a design as it prints (the logo as the letterhead prints it). */
export function previewParts(kind: DesignKind, o: DesignOption, brand: PublicBrand, logo: string | null): { header: string; footer: string; body: string } {
  const p = o.palette;
  switch (kind) {
    case "header": return { header: renderHeader(o.spec as PartSpec, p, brand, logoTag(logo, (o.spec as PartSpec).logo.height)), footer: "", body: sampleBody(p) };
    case "footer": return { header: "", footer: renderFooter(o.spec as PartSpec, p, brand), body: sampleBody(p) };
    case "letterhead": { const s = o.spec as LetterheadSpec; const r = renderLetterhead(s, p, brand, logoTag(logo, s.header.logo.height)); return { header: r.header, footer: r.footer, body: sampleBody(p) }; }
    case "wording": return { header: "", footer: "", body: renderWording(o.spec as WordingSpec, p) };
    case "template": return { header: "", footer: "", body: renderWording(o.spec as TemplateSpec, p) };
    default: return { header: "", footer: "", body: sampleBody(p) };
  }
}
/** A short neutral page body for previews of headers, footers and colours. */
export function sampleBody(p: Palette): string {
  return `<h2><span style="color:${p.heading}">Document title</span></h2><p><span style="color:${p.body}">Dear {{student_first_name}},</span></p>`
    + `<p><span style="color:${p.body}">This is how the body of a document prints on this page: a clear heading, readable text and enough space around it.</span></p>`
    + `<table style="width:100%"><tr><td style="background-color:${p.primary}"><span style="color:#FFFFFF"><strong>Item</strong></span></td><td style="background-color:${p.primary}"><span style="color:#FFFFFF"><strong>Detail</strong></span></td></tr>`
    + `<tr><td><span style="color:${p.body}">Course</span></td><td><span style="color:${p.body}">{{course_name}}</span></td></tr></table>`
    + `<p><span style="font-size:8pt;color:${p.muted}">Small print looks like this.</span></p>`;
}
/** The page tokens shown as they will print on page 1 of 2. */
export const forPreview = (html: string) => sanitizeRichHtml(html).replace(/\{\{\s*page\.number\s*\}\}/g, "1").replace(/\{\{\s*page\.total\s*\}\}/g, "2");

/** A logo design drawn into a PNG (the browser draws the SVG the engine made; no AI code runs). */
export async function logoPng(spec: LogoSpec, p: Palette, name: string): Promise<File> {
  const { svg, width, height } = renderLogoSvg(spec, p);
  const scale = 2;
  const img = new Image();
  const url = URL.createObjectURL(new Blob([svg], { type: "image/svg+xml" }));
  try {
    await new Promise<void>((resolve, reject) => { img.onload = () => resolve(); img.onerror = () => reject(new Error("The logo could not be drawn.")); img.src = url; });
    const c = document.createElement("canvas"); c.width = width * scale; c.height = height * scale;
    c.getContext("2d")!.drawImage(img, 0, 0, c.width, c.height);
    return await new Promise<File>((resolve, reject) => c.toBlob((b) => (b ? resolve(new File([b], `${name.toLowerCase().replace(/[^a-z0-9]+/g, "-") || "logo"}.png`, { type: "image/png" })) : reject(new Error("The logo could not be drawn."))), "image/png"));
  } finally { URL.revokeObjectURL(url); }
}
export const logoSvgUrl = (spec: LogoSpec, p: Palette) => `data:image/svg+xml;charset=utf-8,${encodeURIComponent(renderLogoSvg(spec, p).svg)}`;

const colourList = (p: Palette) => ROLES.map((r) => ({ name: ROLE_LABEL[r], hex: p[r] }));
const pageFrom = (s: PageSpec, base: PageSettings): PageSettings => ({
  ...base, orientation: s.orientation, margins: s.margins, numbering: { show: false, format: base.numbering?.format ?? "Page {page} of {pages}" },
  first_page: { header: true, footer: true }, later_pages: s.firstOnly ? { header: false, footer: true } : { header: true, footer: true },
});

/** Variables for a template from the {{placeholders}} in its wording: mapped to a record field when the catalogue has one, else filled by hand. */
export function variablesFor(html: string, cat: DataSource[], have: Variable[] = []): Variable[] {
  const out = [...have];
  for (const key of tokensOf(html)) {
    if (key.startsWith("page.") || out.some((v) => v.key === key)) continue;
    const field = cat.find((d) => d.key === key || d.key.endsWith(`.${key}`) || keyFrom(d.label) === key);
    out.push({ id: newId(), key, label: key.replace(/_/g, " ").replace(/^\w/, (c) => c.toUpperCase()), type: field?.type ?? "text",
      source: field ? { kind: "record", field: field.key } : { kind: "manual" }, required: true });
  }
  return out;
}

/**
 * The design as the content of the component being edited (a draft). Nothing is published: the admin checks it in and it goes through
 * review and approval like any other change. A template links only published components (letterhead, clauses).
 */
export async function contentFor(component: StudioKind, d: DesignOption, current: StudioContent, ctx: {
  brand: PublicBrand; items: StudioItem[]; versions: StudioVersion[]; catalogue: DataSource[]; letterhead?: string | null;
}): Promise<{ content: StudioContent; note?: string }> {
  const kind = designKindOf(component);
  const p = d.palette;
  switch (kind) {
    case "logo": return { content: { ...current, file: await uploadPicture(await logoPng(d.spec as LogoSpec, p, d.name)) } };
    case "palette": return { content: { ...current, colours: colourList(p) } };
    case "font": { const f = d.spec as FontSpec; return { content: { ...current, family: f.family, fallback: f.fallback } }; }
    case "page_layout": return { content: { ...current, page: pageFrom(d.spec as PageSpec, current.page ?? DEFAULT_PAGE) } };
    case "header": return { content: { ...current, html: sanitizeRichHtml(renderHeader(d.spec as PartSpec, p, ctx.brand)) } };
    case "footer": return { content: { ...current, html: sanitizeRichHtml(renderFooter(d.spec as PartSpec, p, ctx.brand)) } };
    case "letterhead": {
      // A letterhead links published components; the design's header and footer are made as their own drafts by the drawer first.
      const s = d.spec as LetterheadSpec;
      const footerHasPage = s.footer.lines.some((l) => l.role === "page");
      const page = { ...(current.page ?? DEFAULT_PAGE), numbering: { show: !footerHasPage && (current.page?.numbering?.show ?? true), format: current.page?.numbering?.format ?? "Page {page} of {pages}" },
        later_pages: { header: s.laterHeader !== "none", footer: true } };
      return { content: { ...current, page }, note: footerHasPage ? "Page numbers print once, in the footer." : undefined };
    }
    case "wording": return { content: { ...current, html: sanitizeRichHtml(renderWording(d.spec as WordingSpec, p, component !== "clause" && component !== "declaration")) } };
    case "template": {
      const s = d.spec as TemplateSpec;
      const t = current as TemplateContent;
      const blocks: Block[] = [];
      const body = sanitizeRichHtml(renderWording(s, p));
      if (component === "email_template") return { content: { ...t, email: { subject: s.subject || s.title, html: body }, variables: variablesFor(body + s.subject, ctx.catalogue, t.variables), title: s.title } as TemplateContent };
      blocks.push({ type: "text", html: body, label: s.title || "Body" });
      // suggested clauses and policies: only published ones are linked (exact version); the rest are listed for the admin
      const missing: string[] = [];
      for (const name of s.clauses) {
        const hit = [...published("clause", ctx.items, ctx.versions), ...published("policy", ctx.items, ctx.versions), ...published("declaration", ctx.items, ctx.versions), ...published("signature_block", ctx.items, ctx.versions)]
          .find((x) => x.item.name.toLowerCase().includes(name.toLowerCase()) || name.toLowerCase().includes(x.item.name.toLowerCase()));
        if (hit) blocks.push({ type: "part", part: { item: hit.item.id, version: hit.version.id }, label: hit.item.name });
        else missing.push(name);
      }
      const lh = ctx.letterhead ? published("letterhead", ctx.items, ctx.versions).find((x) => x.item.id === ctx.letterhead) : undefined;
      const allHtml = blocks.map((b) => ("html" in b ? b.html : ctx.versions.find((v) => b.type === "part" && v.id === b.part.version)?.content.html ?? "")).join("");
      const content: TemplateContent = { ...t, blocks, variables: variablesFor(allHtml, ctx.catalogue, t.variables), title: s.title || t.title, ...(lh ? { letterhead: { item: lh.item.id, version: lh.version.id } } : {}) };
      return { content, note: missing.length ? `Not in your published library yet (add them later): ${missing.join(", ")}.` : undefined };
    }
    default: return { content: current };
  }
}
export { PAGE_TEXT };
