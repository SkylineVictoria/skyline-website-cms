// CAREER-GUIDED step 3 (owner 2026-12-23): draws a resume or a matching cover letter from a design description (careerDesigns.ts). Everything
// is cut into rows first; rows are then spread over one page (a short resume fills the page, a slightly long one is set a little smaller, never
// under 10 pt) or run on to further pages. Built in the browser; nothing is sent anywhere.
import { brandText } from "./brandText";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, clip, closePath, endPath, moveTo, popGraphicsState, pushGraphicsState, rgb, setCharacterSpacing, appendBezierCurve, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import type { CareerContent, ContactItem, Entry, LetterContent } from "./careerContent";
import { baseLetters } from "./resumePdf";
import { INK, MUTED, SECTION_LABEL, WHITE, accentOf, palette, rgbOf, type Design, type SectionId } from "./careerDesigns";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): how resumes and letters are laid out; no configurable value.
const W = 794, H = 1123, K = 595.28 / W, MIN_PT = 10;
export type FontLoader = (name: string) => Promise<Uint8Array>;
/** The design's fonts, from this site. */
export const siteFonts: FontLoader = async (name) => {
  const r = await fetch(`/career-fonts/${name}.ttf`);
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  if (!r.ok) throw new Error(`font ${r.status}`);
  return new Uint8Array(await r.arrayBuffer());
};
type Face = { font: PDFFont; has: Set<number> | null };
type Faces = { head: Face; body: Face; bold: Face; alt: Face };
type Row = { h: number; glue?: boolean; draw: (page: PDFPage, y: number) => void };
const paint = (hex: string) => { const [r, g, b] = rgbOf(hex); return rgb(r, g, b); };

const plainMarks = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2010-\u2015]/g, "-").replace(/\u2026/g, "...").replace(/[\t\u00A0]/g, " ");
/** Letters the font has; others lose their accent, or are left out. */
function safe(s: string, f: Face): string {
  if (!f.has) return plainMarks([...s.normalize("NFC")].map((c) => (c > "\u00FF" && c < "\u2000" ? baseLetters(c) : c)).join("")).replace(/[^\x20-\x7E\xA0-\xFF]/g, "");
  return [...s.normalize("NFC").replace(/[\t\n]/g, " ")].map((c) => (f.has!.has(c.codePointAt(0)!) ? c : [...plainMarks(baseLetters(c))].filter((x) => f.has!.has(x.codePointAt(0)!)).join(""))).join("");
}
const widthOf = (s: string, f: Face, size: number, track = 0) => f.font.widthOfTextAtSize(s, size) + track * size * Math.max(0, s.length - 1);
function wrap(text: string, f: Face, size: number, width: number): string[] {
  const out: string[] = [];
  let line = "";
  for (let word of safe(text, f).split(/\s+/).filter(Boolean)) {
    while (widthOf(word, f, size) > width && word.length > 1) { // a long email or link: cut where it must
      let n = word.length; while (n > 1 && widthOf(word.slice(0, n), f, size) > width) n -= 1;
      if (line) { out.push(line); line = ""; }
      out.push(word.slice(0, n)); word = word.slice(n);
    }
    const next = line ? `${line} ${word}` : word;
    if (!line || widthOf(next, f, size) <= width) line = next; else { out.push(line); line = word; }
  }
  if (line) out.push(line);
  return out;
}
/** The size at which one text fits the width in one line (an email or a name is never cut off). */
const fitSize = (t: string, f: Face, size: number, width: number, track = 0) => { const w = widthOf(t, f, size, track); return w <= width ? size : Math.max(5, (size * width) / w); };
/** One line of text in a line box `lead` high (all in design pixels, y from the top). */
function put(page: PDFPage, s: string, x: number, y: number, f: Face, size: number, lead: number, hex: string, track = 0) {
  if (track) page.pushOperators(setCharacterSpacing(track * size * K));
  page.drawText(s, { x: x * K, y: (H - y - lead / 2 - size * 0.35) * K, size: size * K, font: f.font, color: paint(hex) });
  if (track) page.pushOperators(setCharacterSpacing(0));
}
const box = (page: PDFPage, x: number, y: number, w: number, h: number, hex: string) => page.drawRectangle({ x: x * K, y: (H - y - h) * K, width: w * K, height: h * K, color: paint(hex) });
function round(page: PDFPage, x: number, y: number, w: number, h: number, r: number, hex: string) {
  const q = Math.min(r, w / 2, h / 2);
  page.drawSvgPath(`M${q} 0H${w - q}A${q} ${q} 0 0 1 ${w} ${q}V${h - q}A${q} ${q} 0 0 1 ${w - q} ${h}H${q}A${q} ${q} 0 0 1 0 ${h - q}V${q}A${q} ${q} 0 0 1 ${q} 0Z`, { x: x * K, y: (H - y) * K, scale: K, color: paint(hex) });
}
const ICONS: Record<ContactItem["kind"], string> = { phone: "M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a1 1 0 0 1-1 1A15 15 0 0 1 4 5a1 1 0 0 1 1-1z", email: "M3 6h18v12H3zM3 7l9 7 9-7", place: "M12 21s7-6.5 7-11a7 7 0 1 0-14 0c0 4.5 7 11 7 11z", link: "M10 14a4 4 0 0 0 6 0l3-3a4 4 0 0 0-6-6l-1 1M14 10a4 4 0 0 0-6 0l-3 3a4 4 0 0 0 6 6l1-1" };
const icon = (page: PDFPage, kind: ContactItem["kind"], x: number, y: number, size: number, hex: string) => page.drawSvgPath(ICONS[kind], { x: x * K, y: (H - y) * K, scale: (size / 24) * K, borderColor: paint(hex), borderWidth: 2 });

async function faces(doc: PDFDocument, d: Design, load: FontLoader): Promise<Faces> {
  const standard = async (bold: boolean): Promise<Face> => ({ font: await doc.embedFont(bold ? StandardFonts.HelveticaBold : StandardFonts.Helvetica), has: null });
  try {
    doc.registerFontkit(fontkit);
    const names = [d.spec.fonts.head, d.spec.fonts.body, d.spec.fonts.bold, d.spec.fonts.alt ?? d.spec.fonts.body], made = new Map<string, Face>();
    const bytes = await Promise.all([...new Set(names)].map(async (n) => [n, await load(n)] as const));
    for (const [n, b] of bytes) { const font = await doc.embedFont(b, { subset: true }); made.set(n, { font, has: new Set(font.getCharacterSet()) }); }
    return { head: made.get(names[0])!, body: made.get(names[1])!, bold: made.get(names[2])!, alt: made.get(names[3])! };
  } catch { const bold = await standard(true), body = await standard(false); return { head: bold, body, bold, alt: body }; } // the download never fails for a font
}

export async function buildCareerPdf(d: Design, colour: string | undefined, c: CareerContent, opts: { letter?: LetterContent; photo?: Uint8Array; fonts?: FontLoader } = {}): Promise<Uint8Array> {
  const doc = await PDFDocument.create(), sp = d.spec, side = sp.side, pal = palette(d, accentOf(d, colour));
  doc.setTitle(opts.letter ? "Cover letter" : "Resume"); doc.setCreator(brandText("Skyline Institute of Technology career builder"));
  const f = await faces(doc, d, opts.fonts ?? siteFonts);
  // a name with a letter the heading font does not have is set in the text font instead, so it stays spelled right
  const misses = (x: Face) => !!x.has && [...c.name.normalize("NFC")].some((k) => !x.has!.has(k.codePointAt(0)!));
  if (misses(f.bold)) try { const font = await doc.embedFont(await (opts.fonts ?? siteFonts)("Inter-700"), { subset: true }); f.bold = { font, has: new Set(font.getCharacterSet()) }; } catch { /* plain letters then */ }
  if (misses(f.head) && !misses(f.bold)) f.head = f.bold;
  let photo: PDFImage | null = null;
  if (side?.photo && opts.photo) try { photo = await doc.embedJpg(opts.photo); } catch { photo = null; }

  // ---- shared parts, as rows at scale s
  type Area = { x: number; w: number; ink: string; muted: string };
  const maker = (s: number, a: Area) => {
    const size = sp.size * s, lead = size * sp.lead;
    const text = (t: string, face: Face = f.body, z = size, hex = a.ink, x = 0, l = z * sp.lead): Row[] => wrap(t, face, z, a.w - x).map((line) => ({ h: l, draw: (p, y) => put(p, line, a.x + x, y, face, z, l, hex) }));
    const bullet = (t: string, w = a.w, x = 0): Row[] => wrap(t, f.body, size, w - 17).map((line, i) => ({ h: lead, draw: (p, y) => {
      if (!i) p.drawCircle({ x: (a.x + x + 7) * K, y: (H - y - lead / 2) * K, size: size * 0.16 * K, color: paint(a.ink) });
      put(p, line, a.x + x + 17, y, f.body, size, lead, a.ink); } }));
    const space = (h: number): Row => ({ h, draw: () => undefined });
    const glued = (rows: Row[], n = rows.length) => rows.map((r, i) => (i < n ? { ...r, glue: true } : r));
    const entry = (e: Entry): Row[] => {
      const when = safe(e.when ?? "", f.bold), z = size * 0.94, ww = when ? widthOf(when, f.bold, z) + 14 : 0;
      const head: Row[] = e.title ? wrap(e.title, f.bold, size, a.w - ww).map((line, i) => ({ h: lead, draw: (p, y) => { put(p, line, a.x, y, f.bold, size, lead, a.ink); if (!i && when) put(p, when, a.x + a.w - ww + 14, y, f.bold, z, lead, a.muted); } })) : [];
      const sub = e.place ? text(e.place, f.body, size, a.muted) : [], body = [...(e.text ? text(e.text) : []), ...e.lines.flatMap((l) => bullet(l))];
      return [...glued([...head, ...sub], head.length + sub.length - (body.length ? 0 : 1)), ...body];
    };
    const entries = (list: Entry[]) => list.flatMap((e, i) => [...(i ? [space(10 * s)] : []), ...entry(e)]);
    /** Entries set in by 29 with a dot at the first line and a line down the rest. */
    const dotted = (list: Entry[], left: number) => list.flatMap((e, i) => [...(i ? [space(10 * s)] : []), ...entry(e).map((r, n): Row => ({ ...r, draw: (p, y) => {
      if (!n) p.drawCircle({ x: (left + 6.5) * K, y: (H - y - lead / 2) * K, size: 6.5 * K, color: paint(pal.accent) }); else box(p, left + 5.5, y, 2, r.h, pal.tint);
      r.draw(p, y); } }))]);
    const pairs = (list: string[]): Row[] => {
      if (a.w < 380) return list.flatMap((t) => bullet(t));
      const w = (a.w - 28) / 2, half = Math.ceil(list.length / 2), cols = [list.slice(0, half), list.slice(half)].map((l, i) => l.flatMap((t) => bullet(t, w, i * (w + 28))));
      return Array.from({ length: Math.max(cols[0].length, cols[1].length) }, (_, i) => ({ h: lead, draw: (p, y) => cols.forEach((k) => k[i]?.draw(p, y)) }));
    };
    const chips = (list: string[]): Row[] => {
      const rows: { t: string; x: number; w: number }[][] = [[]], ch = lead + 10 * s; let x = 0;
      for (const item of list) for (const t of wrap(item, f.bold, size, a.w - 26)) { const w = widthOf(t, f.bold, size) + 26; if (x && x + w > a.w) { rows.push([]); x = 0; } rows.at(-1)!.push({ t, x, w }); x += w + 7; }
      return rows.map((r) => ({ h: ch + 7 * s, draw: (p, y) => r.forEach((k) => { round(p, a.x + k.x, y, k.w, ch, 16 * s, pal.tint); put(p, k.t, a.x + k.x + 13, y + 5 * s, f.bold, size, lead, a.ink); }) }));
    };
    return { size, lead, text, bullet, space, glued, entries, dotted, pairs, chips };
  };
  const has: Record<SectionId, boolean> = { about: !!c.about, skills: !!c.skills.length, licences: !!c.licences.length && sp.header !== "strip", languages: !!c.languages.length, education: !!c.education.length, projects: !!c.projects.length, work: !!c.work.length, volunteering: !!c.volunteering.length, // one-column designs leave out a bare "Available on request" (as designed); named referees are always there
    referees: !!side || c.referees.some((x) => x.title) };
  const section = (id: SectionId, s: number, a: Area): Row[] => {
    const label = sp.heading === "label", framed = sp.heading === "box", dots = !!sp.dots && (id === "education" || id === "work"), inset = dots ? 29 : framed ? 15 : 0;
    const inner = label ? { ...a, x: a.x + 168, w: a.w - 168 } : { ...a, x: a.x + inset, w: a.w - inset - (framed ? 15 : 0) }, m = maker(s, inner);
    const body = id === "about" ? m.text(c.about) : id === "skills" ? (sp.skills === "chips" ? m.chips(c.skills) : m.pairs(c.skills)) : id === "licences" ? (c.licences.length > 3 ? m.pairs(c.licences) : c.licences.flatMap((t) => m.bullet(t))) : id === "languages" ? m.text(c.languages.join(", ")) : dots ? m.dotted(c[id], a.x) : m.entries(c[id]);
    const z = sp.headSize * s, hex = sp.headAccent ? pal.text : INK, title = safe(sp.caps ? SECTION_LABEL[id].toUpperCase() : SECTION_LABEL[id], f.head);
    if (label) {
      const [first, ...rest] = body, lines = wrap(title, f.head, z, 142);
      while (rest.length + 1 < lines.length) rest.push(m.space(m.lead));
      const top: Row = { h: 12 * s + first.h, glue: first.glue || lines.length > 1, draw: (p, y) => { box(p, a.x, y, a.w, 1.5, pal.accent); lines.forEach((l, i) => put(p, l, a.x, y + 12 * s + i * z * 1.4, f.head, z, z * 1.4, hex)); first.draw(p, y + 12 * s); } };
      return [top, ...rest];
    }
    if (framed) { // a bar in the design's colour; the frame is drawn row by row, so it stays whole over a page break
      const bar = z * 1.2 + 10, edges = (p: PDFPage, y: number, h: number) => { box(p, a.x, y, 1.5, h + 0.4, pal.accent); box(p, a.x + a.w - 1.5, y, 1.5, h + 0.4, pal.accent); };
      return [{ h: bar + 10 * s, glue: true, draw: (p, y) => { box(p, a.x, y, a.w, bar, pal.accent); put(p, title, a.x + 12, y + 5, f.head, z, z * 1.2, pal.on); edges(p, y + bar, 10 * s); } },
        ...body.map((r, i): Row => ({ ...r, glue: r.glue || i === body.length - 1, draw: (p, y) => { edges(p, y, r.h); r.draw(p, y); } })), { h: 11 * s, draw: (p, y) => { edges(p, y, 11 * s - 1.5); box(p, a.x, y + 11 * s - 1.5, a.w, 1.5, pal.accent); } }];
    }
    if (sp.heading === "band") return [{ h: z * 1.3 + 10 + 7 * s, glue: true, draw: (p, y) => { box(p, a.x, y, a.w, z * 1.3 + 10, pal.tint); put(p, title, a.x + 10, y + 5, f.head, z, z * 1.3, hex); } }, ...body];
    if (sp.heading === "mark") return [{ h: z * 1.2 + 6 + 7 * s, glue: true, draw: (p, y) => { box(p, a.x - 9, y, widthOf(title, f.head, z) + 18, z * 1.2 + 6, pal.accent); put(p, title, a.x, y + 3, f.head, z, z * 1.2, pal.on); } }, ...body];
    if (sp.under) { const u = sp.under; return [{ h: z * 1.1 + 5 + u.w + 7 * s, glue: true, draw: (p, y) => { put(p, title, a.x, y, f.head, z, z * 1.1, hex); box(p, a.x, y + z * 1.1 + 5, a.w, u.w, u.hex); } }, ...body]; }
    const rule = sp.heading === "rule" ? 9 * s : 0;
    return [{ h: rule + z * 1.2 + 7 * s, glue: true, draw: (p, y) => { if (rule) box(p, a.x, y, a.w, 1, "#9AA0A6"); put(p, title, a.x, y + rule, f.head, z, z * 1.2, hex); } }, ...body];
  };

  // ---- the header of each design; returns its height
  const pages: PDFPage[] = [], above = sp.header !== "side"; // a header over both columns: the panel starts under it on the first page
  const panel = (p: PDFPage, y: number) => { if (side && side.look !== "clear") box(p, side.right ? W - side.width : 0, y, side.width, H - y, pal.panel); };
  const addPage = () => { const p = doc.addPage([595.28, 841.89]); if (sp.cards) box(p, 0, 0, W, H, pal.tint); if (sp.rail) box(p, 0, 0, sp.rail.width, H, pal.accent); if (pages.length || !above) panel(p, 0); pages.push(p); return p; };
  const contactFlow = (page: PDFPage | null, x: number, y: number, w: number, s: number, hex: string, o: { icons?: boolean; gap?: number; right?: boolean; centre?: boolean; bold?: boolean; size?: number; first?: string; iconHex?: string } = {}): number => {
    const m = o.size ?? sp.size * s, l = m * sp.lead, face = o.bold ? f.bold : f.body, ic = o.icons ? 22 : 0, rows: { t: string; k: ContactItem["kind"]; w: number; z: number; b?: boolean }[][] = [[]]; let at = 0;
    if (o.first) { const t = safe(o.first, f.bold), z = fitSize(t, f.bold, m, w), tw = widthOf(t, f.bold, z); rows[0].push({ t, k: "link", w: tw, z, b: true }); at = tw + (o.gap ?? 18); }
    for (const i of c.contacts) { const t = safe(i.text, face), z = fitSize(t, face, m, w - ic), tw = widthOf(t, face, z) + ic; if (at && at + tw > w) { rows.push([]); at = 0; } rows.at(-1)!.push({ t, k: i.kind, w: tw, z }); at += tw + (o.gap ?? 18); }
    if (page) rows.forEach((r, n) => { const used = r.reduce((q, i) => q + i.w, 0) + (r.length - 1) * (o.gap ?? 18); let px = o.right ? x + w - used : o.centre ? x + (w - used) / 2 : x; for (const i of r) { if (o.centre && i !== r[0]) put(page, "\u00B7", px - (o.gap ?? 18) / 2 - 2, y + n * (l + 4), f.body, m, l, hex); if (o.icons && !i.b) icon(page, i.k, px, y + n * (l + 4) + (l - 15) / 2, 15, o.iconHex ?? pal.text); put(page, i.t, px + (i.b ? 0 : ic), y + n * (l + 4), i.b ? f.bold : face, i.z, l, hex); px += i.w + (o.gap ?? 18); } });
    return rows.length * (l + 4) - 4;
  };
  /** A contact line that would get too small beside the headline: contacts then go under it, over the full width. */
  const tiny = (face: Face, size: number, width: number) => c.contacts.some((i) => fitSize(safe(i.text, face), face, size, width) < 9.5);
  /** The name on one line, else on two or more: smaller first, and never broken inside a word. */
  const fitName = (w: number, max: number, min: number, name = c.name) => {
    const n = safe(name, f.head), all = (z: number) => widthOf(n, f.head, z, sp.nameTrack) <= w; let z = max;
    while (z > min && !all(z)) z -= 1;
    while (z > 10 && n.split(" ").some((t) => widthOf(t, f.head, z) > w)) z -= 1;
    return { z, lines: all(z) ? [n] : wrap(n, f.head, z, w) };
  };
  const initials = () => safe(c.name.split(/\s+/).filter(Boolean).map((x) => x[0]).slice(0, 2).join("").toUpperCase(), f.head);
  const drawName = (p: PDFPage, x: number, y: number, n: { z: number; lines: string[] }, hex: string, l = 1) => { n.lines.forEach((t, i) => put(p, t, x, y + i * n.z * l, f.head, n.z, n.z * l, hex, sp.nameTrack)); return n.lines.length * n.z * l; };
  const header = (p: PDFPage, s: number): number => {
    const x = sp.padX, w = W - 2 * x, m = sp.size * s, l = m * sp.lead;
    if (sp.header === "split") {
      const o = sp.split, lines = o?.lines ? 28 : 0, top = o ? o.top + lines : 50;
      const n = fitName(w * 0.62, sp.nameSize, 30), nh = n.lines.length * n.z, ch = c.contacts.length * (l + 5) - 5, h = Math.max(nh, ch), y = top, ink = o?.ink ? INK : pal.text;
      const close = (end: number) => { if (!o) return end + 24; if (!o.lines) return end + o.gap; box(p, x, o.top, w, 6, pal.accent); box(p, x, end + 18, w, 1, pal.accent); return end + 19 + o.gap; };
      if (c.contacts.some((i) => fitSize(safe(i.text, f.body), f.body, m, w * 0.36) < 10)) return close(top + drawName(p, x, top, n, ink) + 8 + contactFlow(p, x, top + 8 + nh, w, s, MUTED)); // a very long email goes under the name
      drawName(p, x, o?.icons ? y + (h - nh) / 2 : y + h - nh, n, ink);
      if (o?.icons) { const wide = Math.max(...c.contacts.map((i) => widthOf(safe(i.text, f.body), f.body, fitSize(safe(i.text, f.body), f.body, m, w * 0.36))), 0) + 22; c.contacts.forEach((i, k) => { const t = safe(i.text, f.body), at = y + h - ch + k * (l + 5); icon(p, i.kind, x + w - wide, at + (l - 15) / 2, 15, pal.text); put(p, t, x + w - wide + 22, at, f.body, fitSize(t, f.body, m, w * 0.36), l, MUTED); }); return close(y + h); }
      c.contacts.forEach((i, k) => { const t = safe(i.text, f.body), z = fitSize(t, f.body, m, w * 0.36); put(p, t, x + w - widthOf(t, f.body, z), y + h - ch + k * (l + 5), f.body, z, l, o ? INK : MUTED); });
      return close(y + h);
    }
    if (sp.header === "frame") {
      const L = W - 2 * x - 250, n = fitName(L - 48, sp.nameSize, 26), nh = n.lines.length * n.z * 1.05, hl = wrap(c.headline, f.bold, 16 * s, L - 48), cs = c.contacts.map((i) => { const t = safe(i.text, f.head), z = fitSize(t, f.head, 13 * s, 218); return z >= 9.5 ? { z, t: [t] } : { z: 10, t: wrap(t, f.head, 10, 218) }; }), ch = cs.reduce((q, i) => q + i.t.length * 19.5 + 5, -5), h = Math.max(24 + nh + 8 + hl.length * 23 + 22, ch + 32), y = 34;
      for (const [bx, by, bw, bh] of [[x, y, w, 2], [x, y + h - 2, w, 2], [x, y, 2, h], [x + w - 2, y, 2, h], [x + L, y, 2, h]]) box(p, bx, by, bw, bh, pal.accent);
      drawName(p, x + 24, y + 24, n, pal.text, 1.05); hl.forEach((t, i) => put(p, t, x + 24, y + 32 + nh + i * 23, f.bold, 16 * s, 23, pal.text));
      let cy = y + (h - ch) / 2; for (const i of cs) { for (const t of i.t) { put(p, t, x + L + 18, cy, f.head, i.z, 19.5, pal.text); cy += 19.5; } cy += 5; }
      return y + h;
    }
    if (sp.header === "full" || sp.header === "strip") {
      const strip = sp.header === "strip", z = strip ? m : m * 1.08, zl = z * sp.lead, bg = strip ? INK : pal.accent, ink = strip ? WHITE : pal.on, top = strip ? 40 : 56, k = strip ? 1 : 0.95;
      const shown = sp.caps ? { ...c, name: c.name.toUpperCase() } : c, n = fitName(w, sp.nameSize, 34, shown.name), nh = n.lines.length * n.z * k, hw = Math.min(widthOf(safe(c.headline, f.bold), f.bold, z), w * 0.42), tight = tiny(f.body, z, w - hw - 24), hl = wrap(c.headline, f.bold, z, tight ? w : w * 0.42 + 1), cw = w - (hl.length && !tight ? hw + 24 : 0), ch = contactFlow(null, 0, 0, cw, s, ink, { size: z }), under = tight ? hl.length * zl + 4 : 0;
      const row = Math.max(ch + under, hl.length * zl), h = top + nh + (strip ? 12 : 14) + row + (strip ? 30 : 36), y = top + nh + (strip ? 12 : 14);
      box(p, 0, 0, W, h, bg); drawName(p, x, top, n, ink, k); hl.forEach((t, i) => put(p, t, x, y + i * zl, f.bold, z, zl, strip ? pal.glow : ink)); contactFlow(p, x + w - cw, y + under, cw, s, ink, { size: z, right: !tight });
      if (!strip || !c.licences.length || opts.letter) return h;
      const rows: { t: string; x: number }[][] = [[]]; let at = 0; // the licences on a strip of colour: what employers look for first
      for (const i of c.licences) for (const t of wrap(i, f.bold, m, w)) { const tw = widthOf(t, f.bold, m); if (at && at + tw > w) { rows.push([]); at = 0; } rows.at(-1)!.push({ t, x: at }); at += tw + 34; }
      const sh = 28 + rows.length * l + (rows.length - 1) * 4; box(p, 0, h, W, sh, pal.accent); rows.forEach((r, i) => r.forEach((j) => put(p, j.t, x + j.x, h + 14 + i * (l + 4), f.bold, m, l, pal.on)));
      return h + sh;
    }
    if (sp.header === "rail") {
      const left = sp.rail!.width + sp.rail!.gap, rw = W - left - sp.padX, n = fitName(rw, sp.nameSize, 34), nh = drawName(p, left, 52, n, INK, 0.95), y = 62 + nh, hl = wrap(c.headline, f.bold, m, rw), hw = hl.length === 1 ? widthOf(hl[0], f.bold, m) + 22 : 0, tight = !hw || hw > rw * 0.55 || tiny(f.body, m, rw - hw);
      hl.forEach((t, i) => put(p, t, left, y + i * l, f.bold, m, l, pal.text));
      return tight ? y + hl.length * l + 4 + contactFlow(p, left, y + hl.length * l + 4, rw, s, MUTED, { gap: 22 }) + 26 : y + contactFlow(p, left + hw, y, rw - hw, s, MUTED, { gap: 22 }) + 26;
    }
    if (sp.header === "soft") {
      const nh = drawName(p, x, 52, fitName(w, sp.nameSize, 34), pal.text), hl = wrap(c.headline, f.bold, 19 * s, w); hl.forEach((t, i) => put(p, t, x, 60 + nh + i * 28, f.bold, 19 * s, 28, INK));
      return 60 + nh + hl.length * 28 + 30;
    }
    if (sp.header === "initials") {
      const n = fitName(w - 140, sp.nameSize, 30), nh = n.lines.length * n.z, hl = wrap(c.headline, f.body, 17 * s, w - 140), th = nh + 6 + hl.length * 25, h = Math.max(112, th), t = initials(), z = fitSize(t, f.head, 58, 96);
      box(p, x, 48 + (h - 112) / 2, 112, 112, pal.accent); put(p, t, x + (112 - widthOf(t, f.head, z)) / 2, 48 + (h - z) / 2, f.head, z, z, pal.on);
      drawName(p, x + 140, 48 + (h - th) / 2, n, INK); hl.forEach((k, i) => put(p, k, x + 140, 48 + (h - th) / 2 + nh + 6 + i * 25, f.body, 17 * s, 25, INK));
      return 48 + h + 32;
    }
    if (sp.header === "poster") {
      const n = fitName(w + 6, sp.nameSize, 84), k = n.lines.length > 1 ? 0.95 : 0.8, nh = n.lines.length * n.z * k, tight = tiny(f.bold, m, w - 210), hl = wrap(c.headline, f.bold, m, tight ? w : 190), hh = hl.length * l, ch = contactFlow(null, 0, 0, tight ? w : w - 210, s, pal.on, { gap: 20, bold: true }), top = tight ? hh + 4 + ch : Math.max(hh, ch), h = Math.max(252, 36 + top + 24 + nh + 36);
      box(p, 0, 0, W, h, pal.accent); hl.forEach((t, i) => put(p, t, x, 36 + i * l, f.bold, m, l, pal.on)); contactFlow(p, tight ? x : x + 210, tight ? 40 + hh : 36, tight ? w : w - 210, s, pal.on, { gap: 20, bold: true });
      drawName(p, x - 6, h - 36 - nh, n, pal.on, k);
      return h;
    }
    if (sp.header === "pill") {
      const X = x + 32, iw = w - 64, sized = c.contacts.map((i) => { const t = safe(i.text, f.body); return { ...i, t, z: fitSize(t, f.body, m, iw * 0.42) }; }), below = sized.some((i) => i.z < 9.5), cw = below || !sized.length ? 0 : Math.max(...sized.map((i) => widthOf(i.t, f.body, i.z))) + 22, lw = iw - (cw ? cw + 24 : 0);
      const n = fitName(lw, sp.nameSize, 28), nh = n.lines.length * n.z, hl = wrap(c.headline, f.bold, 16 * s, lw), lh = nh + 8 + hl.length * 23, ch = below ? 0 : sized.length * (l + 5) - 5, uh = below ? contactFlow(null, 0, 0, iw, s, pal.on, { icons: true }) + 12 : 0, h = Math.max(lh, ch) + uh + 60, y = 26 + 30 + (h - 60 - uh - lh) / 2;
      round(p, x, 26, w, h, 22, pal.accent); drawName(p, X, y, n, pal.on); hl.forEach((t, i) => put(p, t, X, y + nh + 8 + i * 23, f.bold, 16 * s, 23, pal.on));
      if (below) contactFlow(p, X, 26 + h - 30 - uh + 12, iw, s, pal.on, { icons: true, iconHex: pal.on });
      else sized.forEach((i, k) => { const cy = 26 + (h - ch) / 2 + k * (l + 5); icon(p, i.kind, X + iw - cw, cy + (l - 15) / 2, 15, pal.on); put(p, i.t, X + iw - cw + 22, cy, f.body, i.z, l, pal.on); });
      return 26 + h;
    }
    if (sp.header === "cells") {
      const X = 36, cw = W - 72, n = fitName(cw - 36, sp.nameSize, 34), nh = n.lines.length * n.z * 0.95, hl = wrap(c.headline, f.bold, 16 * s, cw - 36), top = X + 20 + nh + 6 + hl.length * 23 + 16, cols = c.contacts.length === 4 ? 2 : Math.max(1, c.contacts.length), one = cw / cols;
      drawName(p, X + 18, X + 20, n, INK, 0.95); hl.forEach((t, i) => put(p, t, X + 18, X + 26 + nh + i * 23, f.bold, 16 * s, 23, pal.text));
      const cells = c.contacts.map((i) => { const t = safe(i.text, f.alt), z = fitSize(t, f.alt, 12.5 * s, one - 30); return z >= 9.5 ? { z, t: [t] } : { z: 10, t: wrap(t, f.alt, 10, one - 30) }; }); let y = top;
      for (let i = 0; i < cells.length; i += cols) { const r = cells.slice(i, i + cols), h = Math.max(...r.map((k) => k.t.length)) * 19 + 18; box(p, X, y, cw, 1.5, pal.accent); r.forEach((k, j) => { if (j) box(p, X + j * one, y, 1.5, h, pal.accent); k.t.forEach((t, q) => put(p, t, X + 18 * (cols > 2 ? 0.85 : 1) + j * one, y + 9 + q * 19, f.alt, k.z, 19, INK)); }); y += h; }
      for (const [bx, by, bw, bh] of [[X, X, cw, 1.5], [X, y, cw, 1.5], [X, X, 1.5, y - X], [X + cw - 1.5, X, 1.5, y - X]]) box(p, bx, by, bw, bh, pal.accent);
      return y + 1.5;
    }
    if (sp.header === "stack") {
      const n = fitName(w, sp.nameSize, 28), nh = drawName(p, x, 50, n, INK), hl = wrap(c.headline, f.bold, 18 * s, w), y = 50 + nh + 9; hl.forEach((t, i) => put(p, t, x, y + i * 26, f.bold, 18 * s, 26, pal.text));
      return y + hl.length * 26 + 9 + contactFlow(p, x, y + hl.length * 26 + 9, w, s, MUTED, { icons: true, gap: 22 });
    }
    if (sp.header === "mark") {
      const n = fitName(w - 14, sp.nameSize, 30); let y = 54;
      for (const t of n.lines) { box(p, x - 14, y, widthOf(t, f.head, n.z, sp.nameTrack) + 28, n.z + 16, pal.accent); put(p, t, x, y + 6, f.head, n.z, n.z, pal.on, sp.nameTrack); y += n.z + 16; }
      return y + 14 + contactFlow(p, x, y + 14, w, s, INK, { gap: 22, first: c.headline });
    }
    if (sp.header === "centre") {
      const n = fitName(w, sp.nameSize, 30); n.lines.forEach((t, i) => put(p, t, x + (w - widthOf(t, f.head, n.z)) / 2, 54 + i * n.z, f.head, n.z, n.z, INK)); let y = 54 + n.lines.length * n.z + 8;
      for (const t of wrap(c.headline, f.alt, 19 * s, w)) { put(p, t, x + (w - widthOf(t, f.alt, 19 * s)) / 2, y, f.alt, 19 * s, 25, pal.text); y += 25; }
      y += 8 + contactFlow(p, x, y + 8, w, s, INK, { gap: 24, centre: true }) + 20; box(p, x, y, w, 2, pal.accent); box(p, x, y + 4, w, 1, pal.accent);
      return y + 5;
    }
    if (sp.header === "giant") {
      const n = fitName(w + 7, sp.nameSize, 56), y = 36, nh = drawName(p, x - 4, y, n, INK, 0.92), top = y + nh + 14, half = wrap(c.headline, f.bold, m, w * 0.42), beside = w - 28 - (half.length ? Math.max(...half.map((t) => widthOf(t, f.bold, m))) + 14 : 0), tight = tiny(f.bold, m, beside), hl = tight ? wrap(c.headline, f.bold, m, w - 28) : half, cw = tight ? w - 28 : beside, under = tight ? hl.length * l + 4 : 0;
      const ch = contactFlow(null, 0, 0, cw, s, pal.on), bh = Math.max(ch + under, hl.length * l) + 20;
      box(p, x, top, w, bh, pal.accent); hl.forEach((t, i) => put(p, t, x + 14, (tight ? top + 10 : top + (bh - hl.length * l) / 2) + i * l, f.bold, m, l, pal.on));
      contactFlow(p, x + w - 14 - cw, tight ? top + 10 + under : top + (bh - ch) / 2, cw, s, pal.on, { right: !tight, bold: true });
      return top + bh;
    }
    if (sp.header === "card") {
      const n = fitName(W - 52 - 68, sp.nameSize, 34), hl = wrap(c.headline, f.bold, m, W - 120), nh = n.lines.length * n.z, ch = contactFlow(null, 0, 0, W - 120, s, INK, { icons: true, gap: 22 });
      const beside = hl.length === 1 && n.lines.length === 1 && widthOf(n.lines[0], f.head, n.z, sp.nameTrack) + widthOf(hl[0], f.bold, m) + 30 <= W - 120, hh = beside ? 0 : hl.length * l + 8, ph = 30 + nh + 12 + hh + ch + 26;
      round(p, 26, 26, W - 52, ph, 26, pal.tint); drawName(p, x, 56, n, pal.text); hl.forEach((t, i) => (beside ? put(p, t, W - x - widthOf(t, f.bold, m), 56 + nh - l, f.bold, m, l, INK) : put(p, t, x, 56 + nh + 6 + i * l, f.bold, m, l, INK)));
      contactFlow(p, x, 56 + nh + 12 + hh, W - 120, s, INK, { icons: true, gap: 22 });
      return 26 + ph;
    }
    if (sp.header === "line") {
      const n = fitName(w, sp.nameSize, 26), nw = widthOf(n.lines[0], f.head, n.z, sp.nameTrack), one = contactFlow(null, 0, 0, w - nw - 24, s, INK, { gap: 16 }) <= l + 1, nh = drawName(p, x, 42, n, INK, 1.1);
      const ch = contactFlow(p, one ? x + nw + 24 : x, one ? 42 + nh - l - n.z * 0.12 : 42 + nh + 4, one ? w - nw - 24 : w, s, INK, { gap: 16, right: one });
      return 42 + nh + (one ? 0 : ch + 4);
    }
    return 0;
  };

  /** Rows on a white rounded card, drawn row by row so a card can run over a page. */
  const cardOf = (rows: Row[], x: number, w: number, pad: number): Row[] => {
    const r = Math.min(18, pad), corner = `A${r} ${r} 0 0 1`, cap = (up: boolean): Row => ({ h: pad, glue: up, draw: (p, y) => p.drawSvgPath(up ? `M0 ${pad + 0.4}V${r}${corner} ${r} 0H${w - r}${corner} ${w} ${r}V${pad + 0.4}Z` : `M0 0H${w}V${pad - r}${corner} ${w - r} ${pad}H${r}${corner} 0 ${pad - r}Z`, { x: x * K, y: (H - y) * K, scale: K, color: paint(WHITE) }) });
    return [cap(true), ...rows.map((r, i): Row => ({ ...r, glue: r.glue || i === rows.length - 1, draw: (p, y) => { box(p, x, y, w, r.h + 0.4, WHITE); r.draw(p, y); } })), cap(false)];
  };

  // ---- the side panel (contact, skills, licences, languages), on the first page's panel and further ones when long
  const sideRows = (s: number): Row[] => {
    if (!side) return [];
    const pad = sp.cards ? 20 : 0, left = (side.right ? W - side.width : 0) + side.padX, outer = side.width - side.padX - (side.padR ?? side.padX), a: Area = { x: left + pad, w: outer - 2 * pad, ink: pal.panelInk, muted: pal.panelInk }, m = maker(s, a), rows: Row[] = [], gap = (sp.cards ? 14 : 26) * s;
    if (side.photo) {
      const r = 80 * s, cx = side.width / 2, two = initials();
      rows.push({ h: r * 2 + gap, draw: (p, y) => {
        const X = cx * K, Y = (H - y - r) * K, R = r * K, q = R * 0.5523;
        if (!photo) { p.drawCircle({ x: X, y: Y, size: R, color: paint(pal.tint) }); put(p, two, cx - widthOf(two, f.head, 60 * s) / 2, y + r - 36 * s, f.head, 60 * s, 72 * s, INK); return; }
        const k = Math.max((2 * R) / photo.width, (2 * R) / photo.height), pw = photo.width * k, ph = photo.height * k;
        p.pushOperators(pushGraphicsState(), moveTo(X + R, Y), appendBezierCurve(X + R, Y + q, X + q, Y + R, X, Y + R), appendBezierCurve(X - q, Y + R, X - R, Y + q, X - R, Y), appendBezierCurve(X - R, Y - q, X - q, Y - R, X, Y - R), appendBezierCurve(X + q, Y - R, X + R, Y - q, X + R, Y), closePath(), clip(), endPath());
        p.drawImage(photo, { x: X - pw / 2, y: Y - ph / 2, width: pw, height: ph }); p.pushOperators(popGraphicsState());
      } });
    }
    if (side.nameInside) {
      const words = safe(c.name, f.head).split(" ").filter(Boolean); let z = sp.nameSize * s; while (z > 9 && words.some((t) => widthOf(t, f.head, z, sp.nameTrack) > a.w)) z -= 1;
      words.forEach((t) => rows.push({ h: z * 1.02, glue: true, draw: (p, y) => put(p, t, a.x, y, f.head, z, z * 1.02, a.ink, sp.nameTrack) }));
      rows.push(m.space(12 * s), ...m.text(c.headline, f.bold), m.space(gap));
    }
    const head = (t: string): Row => ({ h: side.headSize * s * 1.2 + 7 * s, glue: true, draw: (p, y) => put(p, t, a.x, y, f.head, side.headSize * s, side.headSize * s * 1.2, pal.panelHead) });
    const item = (t: string, last: boolean): Row[] => { // a fine line under each item, or only a little room
      if (!side.lines) return [...m.text(t), ...(last ? [] : [m.space(5 * s)])];
      const hex = side.lines; return [...m.glued([m.space(6 * s), ...m.text(t)]), { h: 6 * s + 1, draw: (p, y) => box(p, a.x, y + 6 * s, a.w, 1, hex) }];
    };
    const list = (t: string, items: string[]) => { if (!items.length) return; const r = [head(t), ...items.flatMap((i, n) => item(i, n === items.length - 1))]; rows.push(...(sp.cards ? cardOf(r, left, outer, 17 * s) : r), m.space(gap)); };
    if (c.contacts.length && !side.noContact) rows.push(head("Contact"), ...c.contacts.flatMap((i): Row[] => {
      const t = safe(i.text, f.body), one = fitSize(t, f.body, m.size, a.w - 22), z = one >= m.size * 0.72 ? one : m.size * 0.86; // a little smaller on one line, else on two
      return (one === z ? [t] : wrap(t, f.body, z, a.w - 22)).map((line, n) => ({ h: m.lead + 3, draw: (p, y) => { if (!n) icon(p, i.kind, a.x, y + (m.lead - 15) / 2, 15, pal.panelIcon); put(p, line, a.x + 22, y, f.body, z, m.lead, pal.panelSoft); } }));
    }), m.space(gap));
    list(SECTION_LABEL.skills, c.skills); list(SECTION_LABEL.licences, c.licences); list(SECTION_LABEL.languages, c.languages);
    return rows;
  };

  // ---- the main column
  const near = side ? side.width + (side.gap ?? sp.padX) : sp.rail ? sp.rail.width + sp.rail.gap : sp.padX, area: Area = { x: side?.right ? sp.padX : near, w: W - near - sp.padX, ink: INK, muted: MUTED };
  const mainBlocks = (s: number): Row[][] => {
    const m = maker(s, area), blocks: Row[][] = [];
    if (side && !side.nameInside && !above) { const n = fitName(area.w, sp.nameSize * s, 28); blocks.push([...n.lines.map((t): Row => ({ h: n.z * 1.02, draw: (p, y) => put(p, t, area.x, y, f.head, n.z, n.z * 1.02, INK, sp.nameTrack) })), m.space(4), ...m.text(c.headline, f.body, 19 * s, pal.text)]); }
    const inside = (pad: number): Area => ({ ...area, x: area.x + pad, w: area.w - 2 * pad });
    if (!opts.letter) return [...blocks, ...sp.order.filter((id) => has[id]).map((id) => (sp.cards ? cardOf(section(id, s, inside(22)), area.x, area.w, 17 * s) : section(id, s, area)))];
    const L = opts.letter, z = (sp.size + 0.7) * s, line = z * 1.58, q = sp.cards ? maker(s, inside(28)) : m, t = (x: string, face = f.body, size = z, hex = INK) => q.text(x, face, size, hex, 0, size * 1.58);
    const parts = [...blocks, t(L.date), L.to.flatMap((x) => t(x)), t(L.subject, f.bold, z * 1.12, pal.text), t("Dear Hiring Manager,"), ...L.paragraphs.map((x) => x.split("\n").flatMap((y) => t(y))), [...m.glued(t("Kind regards,")), m.space(line * 0.6), ...t(L.name, f.bold)]].filter((b) => b.length);
    return sp.cards ? [cardOf(parts.flatMap((b, i) => (i ? [m.space(15 * s), ...b] : b)), area.x, area.w, 26 * s)] : parts;
  };
  const total = (blocks: Row[][]) => blocks.reduce((n, b) => n + b.reduce((q, r) => q + r.h, 0), 0);

  addPage();
  const measure = await PDFDocument.create(), scrap = () => measure.addPage(); // header height without drawing on the real page
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const bottom = H - sp.padBottom, lowest = Math.min(1, MIN_PT / (sp.size * K));
  const small = opts.letter ? 14 : sp.heading === "label" || sp.heading === "box" ? 6 : 10;
  let s = 1, gap = 0, fits = false;
  for (let k = 1; k >= lowest - 0.001 && !fits; k = Math.round((k - 0.02) * 100) / 100) {
    const under = above ? header(scrap(), k) : 0, top = under + sp.padTop, blocks = mainBlocks(k), room = bottom - top - total(blocks), n = Math.max(1, blocks.length - 1);
    const sideFits = !side || sideRows(k).reduce((q, r) => q + r.h, 0) <= H - under - side.padTop - 24;
    if (room / n >= small * k && sideFits) { fits = true; s = k; gap = Math.min(opts.letter ? 15 : 42, room / n); }
  }
  if (!fits) gap = opts.letter ? 15 : 18;
  let page = pages[0], at = 0;
  const under = above ? header(page, s) : 0; let y = under + sp.padTop;
  if (above) panel(page, under);
  const flow = (rows: Row[], start: number, limit: number, again: number, next: () => PDFPage) => {
    let q = start;
    rows.forEach((r, i) => {
      let need = r.h; for (let j = i; rows[j]?.glue && j + 1 < rows.length; j += 1) need += rows[j + 1].h;
      // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
      if (q + Math.min(need, limit - again) > limit + 0.5 && q > again) { page = next(); q = again; }
      r.draw(page, q); q += r.h;
    });
    return q;
  };
  mainBlocks(s).forEach((b, i) => { if (i) y += gap; y = flow(b, y, bottom, 52, () => { at += 1; return pages[at] ?? addPage(); }); });
  if (side) { page = pages[0]; at = 0; flow(sideRows(s), under + side.padTop, H - 24, above ? 52 : side.padTop, () => { at += 1; return pages[at] ?? addPage(); }); }
  return doc.save();
}
