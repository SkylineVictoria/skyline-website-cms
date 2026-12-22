/**
 * COURSE-FLYER-MAKE (owner 2026-12-22: "After onboarding course allow system to create flyer with preview and download make look wow
 * not attached plz with dynamic content"): a new branded A4 flyer built from the course record (Training.gov.au, CRICOS, website text,
 * units) and Website Settings (name, logo, colour, contact details). Every value comes from the record; a section without data is left
 * out, never filled with made-up text. Pure: fonts, logo and photo come in as bytes, so the same builder runs in the browser and in tests.
 */
import { PDFDocument, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import qrcode from "qrcode-generator";

export interface FlyerImage { bytes: Uint8Array; type: "png" | "jpg" }
export interface FlyerUnit { code: string; name: string; core: boolean }
export interface CourseFlyerData {
  code: string; name: string; level: string | null; cricosCode: string | null;
  durationWeeks: number | null; durationText: string | null; mode: string | null; campus: string | null;
  tuitionFee: number | null; nonTuitionFee: number | null; totalCost: number | null; showFees: boolean;
  description: string | null; entryRequirements: string[]; careers: string[]; units: FlyerUnit[];
  /** Start dates of the course's next open intakes (YYYY-MM-DD), soonest first. */
  intakes: string[];
  courseUrl: string | null;
  institution: { name: string; address: string | null; phone: string | null; email: string | null; website: string | null; rto: string | null; cricos: string | null };
  /** Website Settings primary colour (#rrggbb); the accent of the design. */
  accent: string | null;
}
/** COURSE-FLYER-TEMPLATES: the stored template's design (public.cms_flyer_templates). */
export type FlyerLayout = "classic" | "bold" | "clean" | "split";
export const FLYER_LAYOUTS: { id: FlyerLayout; label: string; hint: string }[] = [
  { id: "classic", label: "Classic", hint: "Dark cover, photo behind, accent bands" },
  { id: "bold", label: "Bold colour", hint: "Cover in the accent colour" },
  { id: "clean", label: "Clean white", hint: "Light cover, framed photo" },
  { id: "split", label: "Photo split", hint: "Photo on the left, title on the right" },
];
export interface FlyerDesign { layout?: FlyerLayout; dark?: string | null; tagline?: string | null; showUnits?: boolean; photoCredit?: string | null }

const A4 = { w: 595.28, h: 841.89 };
const M = 40;
// rule-policy: technical course-flyer-templates 2026-12-22 owner (COURSE-FLYER-TEMPLATES): display / design data; no configurable value.
const NAVY_DEFAULT = rgb(0.067, 0.122, 0.231);
const INK = rgb(0.13, 0.15, 0.2);
const MUTED = rgb(0.42, 0.45, 0.52);
const LINE = rgb(0.89, 0.9, 0.93);
const PAPER = rgb(0.965, 0.97, 0.98);
const WHITE = rgb(1, 1, 1);

const hexColour = (hex: string | null, fallback: RGB): RGB => {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? "").trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
const tint = (c: RGB, t: number) => rgb(c.red + (1 - c.red) * t, c.green + (1 - c.green) * t, c.blue + (1 - c.blue) * t);
// rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
export const aud = (n: number) => "$" + n.toLocaleString("en-AU", { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 });

/** Words wrapped to a width; a word longer than the width stays whole on its own line. */
export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r/g, "").split("\n")) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    let line = "";
    for (const w of words) {
      const next = line ? line + " " + w : w;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else { out.push(line); line = w; }
    }
    if (line) out.push(line);
  }
  return out;
}

/** "Certificate IV in Automotive Mechanical Diagnosis" -> ["Certificate IV in", "Automotive Mechanical Diagnosis"] for the cover. */
export function splitTitle(name: string, level: string | null): [string, string] {
  const m = /^(.*?\b(?:in|of))\s+(.+)$/i.exec(name.trim());
  if (m && (!level || m[1].toLowerCase().startsWith(level.toLowerCase().split(" ")[0]))) return [m[1], m[2]];
  return [level ?? "", name.trim()];
}

const rounded = (x: number, y: number, w: number, h: number, r: number) =>
  `M ${x + r} ${y} H ${x + w - r} Q ${x + w} ${y} ${x + w} ${y + r} V ${y + h - r} Q ${x + w} ${y + h} ${x + w - r} ${y + h} H ${x + r} Q ${x} ${y + h} ${x} ${y + h - r} V ${y + r} Q ${x} ${y} ${x + r} ${y} Z`;

export async function buildCourseFlyerPdf(data: CourseFlyerData, assets: { regular: Uint8Array; bold: Uint8Array; logo?: FlyerImage | null; photo?: FlyerImage | null }, design: FlyerDesign = {}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  pdf.setTitle(`${data.code} ${data.name}`);
  pdf.setAuthor(data.institution.name);
  pdf.setSubject("Course flyer");
  const R = await pdf.embedFont(assets.regular, { subset: true });
  const B = await pdf.embedFont(assets.bold, { subset: true });
  const embed = async (img?: FlyerImage | null): Promise<PDFImage | null> => {
    if (!img) return null;
    try { return img.type === "png" ? await pdf.embedPng(img.bytes) : await pdf.embedJpg(img.bytes); } catch { return null; }
  };
  const logo = await embed(assets.logo);
  const photo = await embed(assets.photo);
  const ACC = hexColour(data.accent, rgb(0.918, 0.4, 0.098));
  const NAVY = hexColour(design.dark ?? null, NAVY_DEFAULT);
  /** An image filling a box, cropped to it (centre). */
  const coverImage = (p: PDFPage, img: PDFImage, x: number, y: number, w: number, h: number) => {
    const scale = Math.max(w / img.width, h / img.height);
    const iw = img.width * scale, ih = img.height * scale;
    p.pushOperators(pushGraphicsState(), rectangle(x, y, w, h), clip(), endPath());
    p.drawImage(img, { x: x + (w - iw) / 2, y: y + (h - ih) / 2, width: iw, height: ih });
    p.pushOperators(popGraphicsState());
  };
  const inst = data.institution;

  // Drawing helpers in top-down coordinates (y = distance from the top of the page).
  const text = (p: PDFPage, s: string, x: number, top: number, size: number, font: PDFFont, color: RGB = INK, opacity = 1) =>
    p.drawText(s, { x, y: A4.h - top - size * 0.8, size, font, color, opacity });
  const box = (p: PDFPage, x: number, top: number, w: number, h: number, r: number, color: RGB, opacity = 1, border?: RGB) =>
    p.drawSvgPath(rounded(0, 0, w, h, r), { x, y: A4.h - top, color, opacity, borderColor: border, borderWidth: border ? 0.8 : 0 });
  // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
  const para = (p: PDFPage, s: string, x: number, top: number, width: number, size: number, font: PDFFont, color: RGB, lead = 1.45, maxLines = 99) => {
    const lines = wrap(s, font, size, width);
    // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
    const shown = lines.slice(0, maxLines);
    // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
    if (lines.length > maxLines && shown.length) shown[shown.length - 1] = shown[shown.length - 1].replace(/\s*\S*$/, "") + "…";
    shown.forEach((l, i) => text(p, l, x, top + i * size * lead, size, font, color));
    return top + shown.length * size * lead;
  };
  const heading = (p: PDFPage, s: string, x: number, top: number) => {
    p.drawRectangle({ x, y: A4.h - top - 13, width: 4, height: 13, color: ACC });
    text(p, s.toUpperCase(), x + 11, top + 1, 10.5, B, NAVY);
    return top + 24;
  };
  const bullets = (p: PDFPage, items: string[], x: number, top: number, width: number, size = 9.5) => {
    let y = top;
    for (const item of items) {
      p.drawCircle({ x: x + 3.5, y: A4.h - y - size * 0.45, size: 3.2, color: ACC });
      y = para(p, item, x + 13, y, width - 13, size, R, INK, 1.4) + 4;
    }
    return y;
  };
  const footer = (p: PDFPage, n: number) => {
    const top = A4.h - 46;
    p.drawRectangle({ x: 0, y: 0, width: A4.w, height: 46, color: NAVY });
    p.drawRectangle({ x: 0, y: 46, width: A4.w, height: 3, color: ACC });
    const left = [inst.address, [inst.phone, inst.email].filter(Boolean).join("  ·  ")].filter(Boolean) as string[];
    left.forEach((l, i) => text(p, l, M, top + 11 + i * 12, 8, i ? B : R, WHITE, i ? 1 : 0.85));
    const right = [inst.rto ? `RTO ${inst.rto}` : "", inst.cricos ? `CRICOS ${inst.cricos}` : ""].filter(Boolean).join("   |   ");
    if (right) text(p, right, A4.w - M - B.widthOfTextAtSize(right, 8), top + 11, 8, B, WHITE);
    const site = (inst.website ?? "").replace(/^https?:\/\//, "").replace(/\/$/, "");
    const pg = site ? `${site}   ·   ${n}` : String(n);
    text(p, pg, A4.w - M - R.widthOfTextAtSize(pg, 8), top + 23, 8, R, WHITE, 0.75);
  };

  // ---------------- Page 1: cover ----------------
  // COURSE-FLYER-TEMPLATES: the cover's design comes from the chosen template (classic, bold, clean, split).
  const p1 = pdf.addPage([A4.w, A4.h]);
  const heroH = 400;
  const factTop = heroH - 34;
  const layout = design.layout ?? "classic";
  const onDark = layout !== "clean";
  let titleX = M, titleW = A4.w - 2 * M - 20;
  if (layout === "classic" || layout === "bold") {
    const bg = layout === "bold" ? ACC : NAVY;
    p1.drawRectangle({ x: 0, y: A4.h - heroH, width: A4.w, height: heroH, color: bg });
    if (photo) {
      coverImage(p1, photo, 0, A4.h - heroH, A4.w, heroH);
      p1.drawRectangle({ x: 0, y: A4.h - heroH, width: A4.w, height: heroH, color: bg, opacity: layout === "bold" ? 0.82 : 0.78 });
    }
    const ring = layout === "bold" ? WHITE : ACC, band1 = layout === "bold" ? NAVY : ACC, band2 = layout === "bold" ? tint(NAVY, 0.3) : tint(ACC, 0.35);
    p1.drawCircle({ x: A4.w - 40, y: A4.h - 70, size: 150, color: ring, opacity: layout === "bold" ? 0.1 : 0.16 });
    p1.drawCircle({ x: A4.w - 40, y: A4.h - 70, size: 95, color: ring, opacity: layout === "bold" ? 0.14 : 0.22 });
    p1.drawSvgPath(`M 0 0 L ${A4.w} 0 L ${A4.w} 34 L 0 70 Z`, { x: 0, y: A4.h - heroH + 70, color: band1 });
    p1.drawSvgPath(`M 0 0 L ${A4.w} 0 L ${A4.w} 10 L 0 46 Z`, { x: 0, y: A4.h - heroH + 46, color: band2, opacity: 0.9 });
  } else if (layout === "clean") {
    p1.drawRectangle({ x: 0, y: A4.h - heroH, width: A4.w, height: heroH, color: PAPER });
    p1.drawRectangle({ x: 0, y: A4.h - 8, width: A4.w, height: 8, color: ACC });
    if (photo) {
      const px = 326, pw = A4.w - M - px, ptop = 112, ph = 226;
      box(p1, px + 6, ptop + 6, pw, ph, 14, ACC, 0.9);
      coverImage(p1, photo, px, A4.h - ptop - ph, pw, ph);
      titleW = px - M - 18;
    } else {
      p1.drawCircle({ x: A4.w - 60, y: A4.h - 210, size: 120, color: ACC, opacity: 0.1 });
      p1.drawCircle({ x: A4.w - 60, y: A4.h - 210, size: 70, color: ACC, opacity: 0.16 });
    }
  } else {
    const split = Math.round(A4.w * 0.42);
    p1.drawRectangle({ x: 0, y: A4.h - heroH, width: A4.w, height: heroH, color: NAVY });
    if (photo) coverImage(p1, photo, 0, A4.h - heroH, split, heroH);
    else p1.drawRectangle({ x: 0, y: A4.h - heroH, width: split, height: heroH, color: ACC });
    p1.drawRectangle({ x: split, y: A4.h - heroH, width: 6, height: heroH, color: ACC });
    titleX = split + 26; titleW = A4.w - titleX - M;
  }
  const HT = onDark ? WHITE : NAVY;

  // Logo card (or the institution's name).
  let top = 34;
  if (logo) {
    const h = 46, w = Math.min(170, (logo.width / logo.height) * h);
    box(p1, M, top, w + 20, h + 16, 10, WHITE, 1, onDark ? undefined : LINE);
    p1.drawImage(logo, { x: M + 10, y: A4.h - top - 8 - h, width: w, height: h });
  } else {
    // Without a logo the name stands in its own column (right of the photo in the split design).
    const nameX = layout === "split" ? titleX : M, nameSize = layout === "split" ? 11 : 14;
    text(p1, inst.name.toUpperCase(), nameX, top + (layout === "split" ? 52 : 18), nameSize, B, HT);
  }
  // Nationally recognised badge.
  const nrt = "NATIONALLY RECOGNISED TRAINING";
  const nw = B.widthOfTextAtSize(nrt, 7.5) + 22;
  box(p1, A4.w - M - nw, top + 18, nw, 22, 11, onDark ? WHITE : ACC, onDark ? 0.12 : 0.08, onDark ? tint(ACC, 0.2) : ACC);
  text(p1, nrt, A4.w - M - nw + 11, top + 25, 7.5, B, onDark ? WHITE : ACC);

  top = 132;
  const chip = data.code;
  const cw = B.widthOfTextAtSize(chip, 11) + 24;
  box(p1, titleX, top, cw, 24, 12, layout === "bold" ? NAVY : ACC);
  text(p1, chip, titleX + 12, top + 6.5, 11, B, WHITE);
  if (data.cricosCode) {
    const cric = `CRICOS COURSE CODE  ${data.cricosCode}`;
    const fitsBeside = B.widthOfTextAtSize(cric, 9) <= titleW - cw - 12;
    text(p1, cric, fitsBeside ? titleX + cw + 12 : titleX, fitsBeside ? top + 7.5 : top + 30, 9, B, layout === "bold" ? WHITE : onDark ? tint(ACC, 0.45) : MUTED);
    if (!fitsBeside) top += 14;
  }
  top += 42;
  const [pre, main] = splitTitle(data.name, data.level);
  const preColour = layout === "bold" ? WHITE : layout === "clean" ? ACC : tint(ACC, 0.25);
  const tagLines = design.tagline ? wrap(design.tagline, B, 12, titleW).slice(0, 2) : [];
  const sub = [data.mode, data.campus].filter(Boolean).join("  ·  ");
  // The cover text stays above the accent bands (classic, bold) or the key-facts cards (clean, split).
  const textFloor = layout === "classic" || layout === "bold" ? heroH - 78 : factTop - 10;
  // The title shrinks until the title, tagline and delivery line fit above the key-facts cards.
  let size = 36;
  let lines = wrap(main.toUpperCase(), B, size, titleW);
  const used = (n: number, s: number) => (pre ? 24 : 0) + n * s * 1.08 + 10 + tagLines.length * 16 + (tagLines.length ? 6 : 0) + (sub ? 14 : 0);
  while ((lines.length > 4 || top + used(lines.length, size) > textFloor) && size > 16) { size -= 2; lines = wrap(main.toUpperCase(), B, size, titleW); }
  if (pre) { text(p1, pre.toUpperCase(), titleX, top, 15, B, preColour); top += 24; }
  lines.forEach((l, i) => text(p1, l, titleX, top + i * size * 1.08, size, B, HT));
  top += lines.length * size * 1.08 + 10;
  tagLines.forEach((l, i) => text(p1, l, titleX, top + i * 16, 12, B, layout === "bold" ? NAVY : onDark ? tint(ACC, 0.3) : ACC));
  if (tagLines.length) top += tagLines.length * 16 + 6;
  if (sub) text(p1, sub, titleX, top, 10.5, R, HT, 0.85);

  // Key facts: cards overlapping the hero's lower edge.
  const facts: [string, string, string][] = [];
  // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
  if (data.durationWeeks || data.durationText) facts.push(["DURATION", data.durationWeeks ? `${data.durationWeeks} weeks` : String(data.durationText), "full time"]);
  if (data.showFees && data.totalCost !== null) facts.push(["TOTAL COST", aud(data.totalCost), "AUD, all inclusive"]);
  if (data.mode) facts.push(["DELIVERY", data.mode, data.campus ?? "on campus"]);
  const core = data.units.filter(u => u.core).length, el = data.units.length - core;
  if (data.units.length) facts.push(["UNITS", `${data.units.length} units`, `${core} core · ${el} elective`]);
  if (facts.length) {
    const gap = 10, fw = (A4.w - 2 * M - gap * (facts.length - 1)) / facts.length;
    facts.forEach(([label, value, note], i) => {
      const x = M + i * (fw + gap);
      box(p1, x + 1.5, factTop + 3, fw, 70, 10, NAVY, 0.12);
      box(p1, x, factTop, fw, 70, 10, WHITE, 1, LINE);
      p1.drawRectangle({ x: x + 14, y: A4.h - factTop - 15, width: 18, height: 3, color: ACC });
      text(p1, label, x + 14, factTop + 21, 7.5, B, MUTED);
      let vs = 15; while (B.widthOfTextAtSize(value, vs) > fw - 28 && vs > 9) vs -= 1;
      text(p1, value, x + 14, factTop + 34, vs, B, NAVY);
      text(p1, note, x + 14, factTop + 54, 7.5, R, MUTED);
    });
  }

  // About / entry / careers.
  top = factTop + 70 + 26;
  const bottom = A4.h - 60;
  const colGap = 24, colW = (A4.w - 2 * M - colGap) / 2;
  if (data.description) {
    top = heading(p1, "About this course", M, top);
    top = para(p1, data.description, M, top, A4.w - 2 * M, 10, R, INK, 1.5, 7) + 16;
  }
  const leftTop = top;
  let l = top, r = top;
  // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
  if (data.entryRequirements.length) { l = heading(p1, "Entry requirements", M, l); l = bullets(p1, data.entryRequirements.slice(0, 6), M, l, colW); }
  if (data.careers.length) {
    r = heading(p1, "Career outcomes", M + colW + colGap, r);
    for (const c of data.careers.slice(0, 6)) {
      const h = Math.max(26, wrap(c, B, 9.5, colW - 40).length * 13 + 12);
      if (r + h > bottom) break;
      box(p1, M + colW + colGap, r, colW, h, 8, tint(ACC, 0.9));
      p1.drawCircle({ x: M + colW + colGap + 14, y: A4.h - r - h / 2, size: 6, color: ACC });
      p1.drawSvgPath("M -3 0 L -1 2.4 L 3.2 -2.4", { x: M + colW + colGap + 14, y: A4.h - r - h / 2, borderColor: WHITE, borderWidth: 1.4 });
      para(p1, c, M + colW + colGap + 28, r + (h - wrap(c, B, 9.5, colW - 40).length * 13) / 2 + 1, colW - 40, 9.5, B, NAVY, 1.37);
      r += h + 6;
    }
  }
  void leftTop;
  // Upcoming intakes as calendar tickets, at the foot of the cover.
  const intakes = data.intakes.slice(0, 5);
  const ticketsTop = Math.max(l, r) + 12;
  if (intakes.length && ticketsTop + 84 <= bottom) {
    // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
    let y = heading(p1, "Upcoming intakes", M, ticketsTop);
    const tg = 10, tw = (A4.w - 2 * M - tg * 4) / 5;
    intakes.forEach((iso, i) => {
      const d = new Date(iso + "T00:00:00Z");
      if (Number.isNaN(d.getTime())) return;
      const x = M + i * (tw + tg);
      box(p1, x, y, tw, 58, 8, WHITE, 1, LINE);
      p1.drawSvgPath(rounded(0, 0, tw, 18, 8) , { x, y: A4.h - y, color: NAVY });
      p1.drawRectangle({ x, y: A4.h - y - 18, width: tw, height: 8, color: NAVY });
      const mon = d.toLocaleString("en-AU", { month: "short", timeZone: "UTC" }).toUpperCase() + " " + d.getUTCFullYear();
      text(p1, mon, x + (tw - B.widthOfTextAtSize(mon, 7.5)) / 2, y + 5, 7.5, B, WHITE);
      const day = String(d.getUTCDate());
      text(p1, day, x + (tw - B.widthOfTextAtSize(day, 20)) / 2, y + 24, 20, B, ACC);
      const wd = d.toLocaleString("en-AU", { weekday: "long", timeZone: "UTC" });
      text(p1, wd, x + (tw - R.widthOfTextAtSize(wd, 7)) / 2, y + 46, 7, R, MUTED);
    });
  }
  footer(p1, 1);
  // FLYER-PHOTOS-COMMONS: a free photo's credit (licence and author) sits just above the cover's footer.
  if (design.photoCredit && assets.photo) {
    let credit = `Photo: ${design.photoCredit.split(": http")[0]}`;
    while (credit.length > 12 && R.widthOfTextAtSize(credit, 6) > A4.w - 2 * M) credit = credit.slice(0, -2) + "…";
    text(p1, credit, M, A4.h - 58, 6, R, MUTED);
  }

  // ---------------- Page 2+: units, fees, apply ----------------
  let page = pdf.addPage([A4.w, A4.h]);
  let n = 2;
  const bandH = 64;
  const band = (p: PDFPage) => {
    p.drawRectangle({ x: 0, y: A4.h - bandH, width: A4.w, height: bandH, color: NAVY });
    p.drawSvgPath(`M 0 0 L 160 0 L 120 ${bandH} L 0 ${bandH} Z`, { x: A4.w - 160, y: A4.h, color: ACC, opacity: 0.9 });
    text(p, data.code, M, 18, 9, B, tint(ACC, 0.35));
    const t = data.name; let s = 15; while (B.widthOfTextAtSize(t, s) > A4.w - 2 * M - 140 && s > 10) s -= 1;
    text(p, t, M, 32, s, B, WHITE);
    if (logo) { const h = 26, w = Math.min(90, (logo.width / logo.height) * h); box(p, A4.w - M - w - 12, 17, w + 12, h + 8, 6, WHITE); p.drawImage(logo, { x: A4.w - M - w - 6, y: A4.h - 21 - h, width: w, height: h }); }
  };
  band(page);
  top = bandH + 28;
  const footTop = A4.h - 62;
  if (data.units.length && design.showUnits !== false) {
    top = heading(page, "What you will study", M, top);
    const note = `${data.units.length} units of competency: ${core} core and ${el} elective.`;
    text(page, note, M, top - 4, 9, R, MUTED); top += 16;
    const tw = A4.w - 2 * M;
    const headRow = (p: PDFPage, y: number) => {
      box(p, M, y, tw, 24, 6, NAVY);
      text(p, "CODE", M + 12, y + 8, 8, B, WHITE); text(p, "UNIT TITLE", M + 100, y + 8, 8, B, WHITE);
      text(p, "TYPE", M + tw - 70, y + 8, 8, B, WHITE);
      return y + 24;
    };
    top = headRow(page, top);
    const sorted = [...data.units].sort((a, b) => Number(b.core) - Number(a.core));
    sorted.forEach((u, i) => {
      const titleLines = wrap(u.name, R, 9, tw - 100 - 90);
      const h = Math.max(22, titleLines.length * 12 + 10);
      if (top + h > footTop - 10) { footer(page, n); page = pdf.addPage([A4.w, A4.h]); n += 1; band(page); top = headRow(page, bandH + 28); }
      if (i % 2 === 0) page.drawRectangle({ x: M, y: A4.h - top - h, width: tw, height: h, color: PAPER });
      text(page, u.code, M + 12, top + (h - 9) / 2, 9, B, NAVY);
      titleLines.forEach((t, k) => text(page, t, M + 100, top + (h - titleLines.length * 12) / 2 + k * 12 + 1.5, 9, R, INK));
      const tag = u.core ? "Core" : "Elective";
      const tgw = B.widthOfTextAtSize(tag, 7.5) + 14;
      box(page, M + tw - 70, top + (h - 16) / 2, tgw, 16, 8, u.core ? ACC : tint(NAVY, 0.88));
      text(page, tag, M + tw - 63, top + (h - 16) / 2 + 4.5, 7.5, B, u.core ? WHITE : NAVY);
      page.drawLine({ start: { x: M, y: A4.h - top - h }, end: { x: M + tw, y: A4.h - top - h }, thickness: 0.5, color: LINE });
      top += h;
    });
    top += 26;
  }

  // Fees and duration cards, side by side.
  const cardH = 132;
  if (top + cardH > footTop - 10) { footer(page, n); page = pdf.addPage([A4.w, A4.h]); n += 1; band(page); top = bandH + 28; }
  const hasFees = data.showFees && (data.totalCost !== null || data.tuitionFee !== null);
  const hasDuration = !!(data.durationWeeks || data.durationText);
  const cards = [hasFees, hasDuration].filter(Boolean).length;
  if (cards) {
    const cg = 14, cwid = (A4.w - 2 * M - cg * (cards - 1)) / cards;
    let x = M;
    if (hasFees) {
      box(page, x, top, cwid, cardH, 12, NAVY);
      page.drawCircle({ x: x + cwid - 34, y: A4.h - top - 34, size: 20, color: ACC, opacity: 0.3 });
      page.drawCircle({ x: x + cwid - 34, y: A4.h - top - 34, size: 11, color: ACC, opacity: 0.6 });
      text(page, "COURSE FEES", x + 18, top + 18, 8, B, tint(ACC, 0.4));
      if (data.totalCost !== null) { text(page, aud(data.totalCost), x + 18, top + 34, 26, B, WHITE); text(page, "total course cost (AUD)", x + 18, top + 66, 8, R, WHITE, 0.75); }
      let fy = top + 86;
      for (const [label, v] of [["Tuition", data.tuitionFee], ["Non-tuition (materials, resources)", data.nonTuitionFee]] as const) {
        if (v === null) continue;
        text(page, label, x + 18, fy, 9, R, WHITE, 0.85);
        text(page, aud(v), x + cwid - 18 - B.widthOfTextAtSize(aud(v), 9), fy, 9, B, WHITE);
        fy += 16;
      }
      x += cwid + cg;
    }
    if (hasDuration) {
      box(page, x, top, cwid, cardH, 12, tint(ACC, 0.9));
      text(page, "DURATION", x + 18, top + 18, 8, B, ACC);
      // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
      text(page, data.durationWeeks ? `${data.durationWeeks}` : String(data.durationText), x + 18, top + 34, 26, B, NAVY);
      // rule-policy: technical course-flyer-make 2026-12-22 owner (COURSE-FLYER-MAKE): part of the rule recorded in fixedRules.ts; no configurable value.
      if (data.durationWeeks) text(page, "weeks", x + 22 + B.widthOfTextAtSize(String(data.durationWeeks), 26), top + 47, 11, B, NAVY);
      const info = [data.mode ? `Delivery: ${data.mode}` : "", data.campus ? `Campus: ${data.campus}` : "", data.level ? `Level: ${data.level}` : ""].filter(Boolean);
      info.forEach((t, i) => text(page, t, x + 18, top + 76 + i * 15, 9, R, INK));
    }
    top += cardH + 22;
  }

  // How to apply, with a QR code to the course page.
  const applyH = 104;
  if (top + applyH > footTop - 10) { footer(page, n); page = pdf.addPage([A4.w, A4.h]); n += 1; band(page); top = bandH + 28; }
  box(page, M, top, A4.w - 2 * M, applyH, 12, WHITE, 1, LINE);
  page.drawRectangle({ x: M, y: A4.h - top - applyH, width: 6, height: applyH, color: ACC });
  text(page, "READY TO START?", M + 24, top + 20, 8, B, ACC);
  text(page, "Apply now", M + 24, top + 34, 20, B, NAVY);
  const contact = [inst.phone ? `Call ${inst.phone}` : "", inst.email ? `Email ${inst.email}` : ""].filter(Boolean).join("   ·   ");
  if (contact) text(page, contact, M + 24, top + 64, 9.5, R, INK);
  if (inst.address) text(page, inst.address, M + 24, top + 80, 9, R, MUTED);
  if (data.courseUrl) {
    const qr = qrcode(0, "M"); qr.addData(data.courseUrl); qr.make();
    const cells = qr.getModuleCount(), qs = 78, cell = qs / cells;
    const qx = A4.w - M - qs - 14, qy = top + (applyH - qs) / 2;
    for (let rr = 0; rr < cells; rr++) for (let cc = 0; cc < cells; cc++)
      if (qr.isDark(rr, cc)) page.drawRectangle({ x: qx + cc * cell, y: A4.h - qy - (rr + 1) * cell, width: cell + 0.05, height: cell + 0.05, color: NAVY });
    const scan = "Scan for details";
    text(page, scan, qx + (qs - R.widthOfTextAtSize(scan, 7)) / 2, qy + qs + 3, 7, R, MUTED);
  }
  top += applyH + 16;
  const fine = `Information is correct at the time of printing and may change. Fees in Australian dollars.${inst.cricos ? ` CRICOS Provider ${inst.cricos}.` : ""}${inst.rto ? ` RTO ${inst.rto}.` : ""}`;
  if (top < footTop - 20) para(page, fine, M, top, A4.w - 2 * M, 7.5, R, MUTED, 1.4, 3);
  footer(page, n);
  return pdf.save();
}
