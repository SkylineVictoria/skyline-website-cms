// CAREER-WRITER (owner 2026-12-23: "allow student to select templates ... and download"): the resume PDF in three designs, built in the browser
// from the career profile and the SLIT courses. Never prints date of birth, visa, passport, USI, gender or nationality (the profile never holds them).
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage, type RGB } from "pdf-lib";
import type { CareerProfile, SkylineFacts } from "./careerProfile";
import { contactLines, shownCourses } from "./careerLines";

export type ResumeDesign = "classic" | "modern" | "site";
// rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): the resume designs; no configurable value.
export const RESUME_DESIGNS: { id: ResumeDesign; label: string; text: string }[] = [
  { id: "classic", label: "Classic", text: "Clean and formal, one column. Suits any job." },
  { id: "modern", label: "Modern", text: "Skills and contact in a side panel. Suits office, business and IT roles." },
  { id: "site", label: "Site ready", text: "Bold header, licences and skills first. Suits trade, building and automotive jobs." },
];

const A4: [number, number] = [595.28, 841.89];
/** Standard PDF fonts print Western European letters only: anything else is changed or left out. */
export const pdfSafe = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2013\u2014]/g, "-").replace(/\u2026/g, "...")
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
      sub: `Skyline Institute of Technology, Melbourne · ${k.status === "completed" ? `Completed ${year(k.end)}` : `Currently studying${k.end ? `, finishing ${year(k.end)}` : ""}`}`,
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

/** Builds the resume PDF in the chosen design. */
export async function buildResumePdf(p: CareerProfile, s: SkylineFacts, design: ResumeDesign): Promise<Uint8Array> {
  const doc = await PDFDocument.create();
  doc.setTitle(`Resume - ${pdfSafe(contactLines(p, s).name)}`); doc.setCreator("Skyline Institute of Technology career builder");
  const r = resumeBlocks(p, s);
  const ink = rgb(0.13, 0.13, 0.15), muted = rgb(0.38, 0.38, 0.42);
  const page = doc.addPage(A4);
  const [W, H] = A4;

  if (design === "classic") {
    const f: Fonts = { body: await doc.embedFont(StandardFonts.TimesRoman), bold: await doc.embedFont(StandardFonts.TimesRomanBold) };
    const name = pdfSafe(r.name);
    page.drawText(name, { x: (W - f.bold.widthOfTextAtSize(name, 24)) / 2, y: H - 70, size: 24, font: f.bold, color: ink });
    const line = pdfSafe([r.headline, ...r.contact].filter(Boolean).join("  |  "));
    const ls = wrap(line, f.body, 10.5, W - 100);
    ls.forEach((l, i) => page.drawText(l, { x: (W - f.body.widthOfTextAtSize(l, 10.5)) / 2, y: H - 92 - i * 14, size: 10.5, font: f.body, color: muted }));
    const top = H - 100 - ls.length * 14;
    page.drawLine({ start: { x: 50, y: top }, end: { x: W - 50, y: top }, thickness: 0.8, color: ink });
    const c = new Cursor(doc, 50, W - 100, top - 14, 50);
    const blocks = [...r.main.slice(0, 1), ...r.side, ...r.main.slice(1)];
    for (const b of blocks) {
      c.need(40); c.text(b.heading.toUpperCase(), f.bold, 11.5, ink, 2);
      c.page.drawLine({ start: { x: 50, y: c.y - 1 }, end: { x: W - 50, y: c.y - 1 }, thickness: 0.4, color: muted }); c.y -= 8;
      if (b.items.length === 1 && b.items[0].bullets && !b.items[0].title) { c.text(b.items[0].bullets.join("  ·  "), f.body, 10.5, ink, 3); c.y -= 8; }
      else c.items(b.items, f, 10.5, ink, muted);
    }
  } else if (design === "modern") {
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
    for (const b of r.main) {
      c.need(40); c.text(b.heading, f.bold, 13, accent, 3);
      c.page.drawRectangle({ x: c.x, y: c.y - 2, width: 28, height: 2, color: accent }); c.y -= 10;
      c.items(b.items, f, 10, ink, muted);
    }
  } else {
    const f: Fonts = { body: await doc.embedFont(StandardFonts.Helvetica), bold: await doc.embedFont(StandardFonts.HelveticaBold) };
    const dark = rgb(0.16, 0.16, 0.18), hi = rgb(0.93, 0.45, 0.13), white = rgb(1, 1, 1);
    page.drawRectangle({ x: 0, y: H - 120, width: W, height: 120, color: dark });
    page.drawRectangle({ x: 0, y: H - 126, width: W, height: 6, color: hi });
    page.drawText(pdfSafe(r.name).toUpperCase(), { x: 45, y: H - 62, size: 24, font: f.bold, color: white });
    if (r.headline) page.drawText(pdfSafe(r.headline), { x: 45, y: H - 84, size: 12, font: f.bold, color: hi });
    const cl = wrap(r.contact.join("   |   "), f.body, 9.5, W - 90);
    cl.slice(0, 2).forEach((l, i) => page.drawText(l, { x: 45, y: H - 102 - i * 12, size: 9.5, font: f.body, color: white }));
    const c = new Cursor(doc, 45, W - 90, H - 146, 50);
    const quick = r.side.filter((b) => b.heading !== "Languages");
    const heading = (t: string) => { c.need(40); c.page.drawRectangle({ x: 45, y: c.y - 14, width: 4, height: 14, color: hi }); c.text(t.toUpperCase(), f.bold, 12, dark, 6, 10); };
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): Site ready puts licences and skills before work and education; no configurable value.
    for (const b of [...r.main.filter((x) => x.heading === "About me"), ...quick, ...r.main.filter((x) => x.heading !== "About me"), ...r.side.filter((b) => b.heading === "Languages")]) {
      heading(b.heading);
      if (b.items.length === 1 && b.items[0].bullets && !b.items[0].title) {
        const list = b.items[0].bullets; const half = Math.ceil(list.length / 2); const y0 = c.y; const colW = (W - 90) / 2;
        const left = new Cursor(doc, 45, colW - 10, y0, 50); left.page = c.page; left.bullets(list.slice(0, half), f, 10, dark, "+");
        const right = new Cursor(doc, 45 + colW, colW - 10, y0, 50); right.page = c.page; right.bullets(list.slice(half), f, 10, dark, "+");
        c.y = Math.min(left.y, right.y) - 8;
      } else c.items(b.items, f, 10, dark, rgb(0.4, 0.4, 0.44));
    }
  }
  return doc.save();
}
