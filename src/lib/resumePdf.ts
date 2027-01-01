// CAREER-WRITER (owner 2026-12-23: "allow student to select templates ... and download"): the resume PDF, built in the browser
// from the career profile and the SLIT courses. Never prints date of birth, visa, passport, USI, gender or nationality (the profile never holds them).
import { brandText } from "./brandText";
import { nameAndTown } from "@/lib/rto";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import type { CareerProfile, SkylineFacts } from "./careerProfile";
import { contactLines, shownCourses } from "./careerLines";
import type { LetterContent } from "./careerContent";

const A4: [number, number] = [595.28, 841.89];
const BASE: Record<string, string> = { Đ: "D", đ: "d", Ł: "L", ł: "l", ı: "i", Œ: "OE", œ: "oe", Ħ: "H", ħ: "h", Ŧ: "T", ŧ: "t" };
/** A letter the font does not have becomes its plain letter ("Đặng" reads "Dang"), never a gap in a name. */
export const baseLetters = (c: string) => BASE[c] ?? c.normalize("NFD").replace(/[\u0300-\u036f]/g, "");
/** Standard PDF fonts print Western European letters only: anything else is changed or left out. */
export const pdfSafe = (s: string) => s.normalize("NFC").replace(/[\u0100-\u024F\u1E00-\u1EFF]/g, baseLetters).replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...")
  .replace(/\u2022/g, "-").replace(/\t/g, " ").replace(/[^\n\x20-\x7E\xA0-\xFF]/g, "");

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of pdfSafe(text).split("\n")) {
    const words = para.split(/\s+/).filter(Boolean);
    if (!words.length) { out.push(""); continue; }
    let line = "";
    for (const w of words) {
      const next = line ? `${line} ${w}` : w;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next; else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
}

type Fonts = { body: PDFFont; bold: PDFFont };
type Block = { heading: string; items: Item[] };
type Item = { title?: string; sub?: string; text?: string; bullets?: string[] };

/** The resume's content, the same for every design. */
export function resumeBlocks(p: CareerProfile, s: SkylineFacts): { name: string; contact: string[]; headline: string; side: Block[]; main: Block[] } {
  const c = contactLines(p, s);
  const courses = shownCourses(p, s);
  const year = (d: string | null) => (d ? d.slice(0, 4) : "");
  const education: Item[] = [
    ...courses.map((k) => ({
      title: `${k.code} ${k.name}`,
      // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): resume wording; no configurable value.
      sub: `${nameAndTown()} · ${k.status === "completed" ? `Completed ${year(k.end)}` : `Currently studying${k.end ? `, finishing ${year(k.end)}` : ""}`}`,
      text: k.finishedUnits.length ? `Units completed include: ${k.finishedUnits.slice(0, 6).map((u) => u.name).join("; ")}.` : undefined,
    })),
    ...(p.education ?? []).filter((e) => e.title).map((e) => ({ title: e.title, sub: [e.place, e.years].filter(Boolean).join(" · "), text: e.note })),
  ];
  const work: Item[] = (p.work ?? []).filter((w) => w.role).map((w) => ({
    title: [w.role, w.employer].filter(Boolean).join(", "),
    sub: [w.place, [w.from, w.to].filter(Boolean).join(" to ")].filter(Boolean).join(" · "),
    bullets: (w.duties ?? "").split("\n").map((x) => x.replace(/^[-•*\s]+/, "").trim()).filter(Boolean),
  }));
  const refs = p.referees?.onRequest !== false && !(p.referees?.people ?? []).length
    ? [{ text: "Available on request." }]
    : (p.referees?.people ?? []).map((r) => ({ title: r.name, sub: [r.role, r.company].filter(Boolean).join(", "), text: [r.phone, r.email].filter(Boolean).join(" · ") }));
  const skills = (p.skills ?? []).map((x) => x.name).filter(Boolean);
  const licences = (p.licences ?? []).filter((l) => l.name).map((l) => (l.detail ? `${l.name} (${l.detail})` : l.name));
  const languages = (p.languages ?? []).filter((l) => l.name).map((l) => (l.level ? `${l.name} (${l.level})` : l.name));
  const main: Block[] = [
    { heading: "About me", items: p.about?.text ? [{ text: p.about.text }] : [] },
    { heading: "Education", items: education },
    { heading: "Course projects", items: (p.projects ?? []).filter((x) => x.title).map((x) => ({ title: x.title, text: x.detail })) },
    { heading: "Work experience", items: work },
    { heading: "Volunteering", items: (p.volunteering ?? []).filter((v) => v.role).map((v) => ({ title: [v.role, v.organisation].filter(Boolean).join(", "), sub: [v.from, v.to].filter(Boolean).join(" to "), text: v.detail })) },
    { heading: "Referees", items: refs },
  ].filter((b) => b.items.length);
  const side: Block[] = [
    { heading: "Skills", items: skills.length ? [{ bullets: skills }] : [] },
    { heading: "Licences and tickets", items: licences.length ? [{ bullets: licences }] : [] },
    { heading: "Languages", items: languages.length ? [{ bullets: languages }] : [] },
  ].filter((b) => b.items.length);
  const course = courses[0];
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): resume wording; no configurable value.
  const headline = p.linkedin?.headline?.split("|")[0]?.trim() || (course ? `${course.name} ${course.status === "completed" ? "graduate" : "student"}` : "");
  return { name: c.name, contact: [c.mobile, c.email, c.suburb, c.linkedin].filter(Boolean), headline, side, main };
}

class Cursor {
  page: PDFPage; y: number; x: number; width: number;
  private doc: PDFDocument; private bottom: number; private onNewPage?: (p: PDFPage) => void;
  constructor(doc: PDFDocument, x: number, width: number, top: number, bottom: number, onNewPage?: (p: PDFPage) => void) {
    this.doc = doc; this.x = x; this.width = width; this.bottom = bottom; this.onNewPage = onNewPage;
    this.page = doc.getPages().at(-1)!; this.y = top;
  }
  need(h: number) {
    if (this.y - h >= this.bottom) return;
    this.page = this.doc.addPage(A4); this.onNewPage?.(this.page); this.y = A4[1] - 50;
  }
  text(s: string, font: PDFFont, size: number, color: RGB, gap = 3, indent = 0) {
    for (const line of wrap(s, font, size, this.width - indent)) {
      this.need(size + gap);
      this.page.drawText(line, { x: this.x + indent, y: this.y - size, size, font, color });
      this.y -= size + gap;
    }
  }
  bullets(list: string[], f: Fonts, size: number, color: RGB, mark: string) {
    for (const b of list) {
      const lines = wrap(b, f.body, size, this.width - 12);
      lines.forEach((line, i) => {
        this.need(size + 3);
        if (i === 0) this.page.drawText(mark, { x: this.x + 2, y: this.y - size, size, font: f.bold, color });
        this.page.drawText(line, { x: this.x + 12, y: this.y - size, size, font: f.body, color });
        this.y -= size + 3;
      });
    }
  }
  items(items: Item[], f: Fonts, size: number, ink: RGB, muted: RGB) {
    for (const it of items) {
      if (it.title) this.text(it.title, f.bold, size + 0.5, ink, 2);
      if (it.sub) this.text(it.sub, f.body, size - 1, muted, 2);
      if (it.text) this.text(it.text, f.body, size, ink, 3);
      if (it.bullets?.length) this.bullets(it.bullets, f, size, ink, "-");
      this.y -= 6;
    }
  }
}

/** CAREER-GUIDED step 3: a cover letter under the same header as the resume. */
function drawLetter(c: Cursor, l: LetterContent, f: Fonts, size: number, ink: RGB, accent: RGB) {
  const para = (t: string, font = f.body, color = ink, z = size) => { c.text(t, font, z, color, 5); c.y -= 10; };
  para(l.date); for (const x of l.to) c.text(x, f.body, size, ink, 5); c.y -= 10;
  para(l.subject, f.bold, accent, size + 1); para("Dear Hiring Manager,");
  for (const t of l.paragraphs) para(t);
  c.need(60); para("Kind regards,"); c.y -= 6; para(l.name, f.bold);
}

/** Builds the resume PDF in Modern, the extra design with its own look, or with `letter` the matching cover letter. The designs of the design page are drawn by careerPdf.ts. */
export async function buildResumePdf(p: CareerProfile, s: SkylineFacts, letter?: LetterContent): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`${letter ? "Cover letter" : "Resume"} - ${pdfSafe(contactLines(p, s).name)}`); doc.setCreator(brandText("Skyline Institute of Technology career builder"));
  const r = resumeBlocks(p, s);
  const ink = rgb(0.13, 0.13, 0.15), muted = rgb(0.38, 0.38, 0.42);
  const page = doc.addPage(A4);
  const [W, H] = A4;

  const f: Fonts = { body: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
  const band = rgb(0.11, 0.27, 0.33), light = rgb(1, 1, 1), soft = rgb(0.82, 0.9, 0.92), accent = rgb(0.11, 0.42, 0.5);
  const sideW = 180;
  const drawBand = (pg: PDFPage) => pg.drawRectangle({ x: 0, y: 0, width: sideW, height: H, color: band });
  drawBand(page);
  const side = new Cursor(doc, 22, sideW - 40, H - 60, 40);
  side.text(r.name, f.bold, 18, light, 4);
  if (r.headline) side.text(r.headline, f.body, 10, soft, 3);
  side.y -= 14;
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): resume wording; no configurable value.
  side.text("CONTACT", f.bold, 9.5, soft, 4); for (const x of r.contact) side.text(x, f.body, 9, light, 3); side.y -= 12;
  for (const b of r.side) { side.text(b.heading.toUpperCase(), f.bold, 9.5, soft, 4); side.bullets(b.items[0].bullets ?? [], f, 9, light, "-"); side.y -= 12; }
  const c = new Cursor(doc, sideW + 28, W - sideW - 56, H - 60, 50, drawBand); c.page = page;
  if (letter) drawLetter(c, letter, f, 10.5, ink, accent);
  for (const b of letter ? [] : r.main) {
    c.need(40); c.text(b.heading, f.bold, 13, accent, 3);
    c.page.drawRectangle({ x: c.x, y: c.y - 2, width: 28, height: 2, color: accent }); c.y -= 10;
    c.items(b.items, f, 10, ink, muted);
  }
  return doc.save();
}
