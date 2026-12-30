// STUDENT-SUPPORT-REGISTER (owner 2026-12-25): the audit PDFs, drawn in the browser: the register (one block per case, so that no words are cut) and one case with its
// support provided, linked communications and full history. Every page says which filters were used, when it was made and by whom.
// rule-policy: technical student-support 2026-12-25 owner (STUDENT-SUPPORT-REGISTER): how the PDFs are laid out; no configurable value.
import { brandText } from "./brandText";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, StandardFonts, rgb, type PDFFont, type PDFPage } from "pdf-lib";
import { siteFonts, type FontLoader } from "./careerPdf";
import { baseLetters } from "./resumePdf";
import { PRIORITY_WORD, RAISED, SOURCE_WORD, STATUS_WORD, areasText, changeLines, dayText, filterWords, timeText, type CaseFull, type ExportData, type Filters } from "./studentSupportCore";

const W = 595.28, H = 841.89, M = 44, INK = rgb(0.11, 0.11, 0.12), SOFT = rgb(0.4, 0.4, 0.42), LINE = rgb(0.85, 0.85, 0.86), BRAND = rgb(0.918, 0.4, 0.098);
interface Face { font: PDFFont; has: Set<number> | null }
const plain = (s: string) => s.replace(/[\u2018\u2019]/g, "'").replace(/[\u201C\u201D]/g, '"').replace(/[\u2010-\u2015]/g, "-").replace(/\u2026/g, "...").replace(/\u00A0/g, " ");
const safe = (s: string, f: Face) => [...s.normalize("NFC").replace(/\t/g, " ")].map((c) => {
  const ok = (x: string) => (f.has ? f.has.has(x.codePointAt(0)!) : /[\x20-\x7E\xA0-\xFF]/.test(x));
  return ok(c) ? c : [...plain(baseLetters(c))].map((x) => (ok(x) ? x : "?")).join("");
}).join("");

class Sheet {
  page!: PDFPage; y = 0; pages: PDFPage[] = []; doc: PDFDocument; text: Face; bold: Face;
  constructor(doc: PDFDocument, text: Face, bold: Face) { this.doc = doc; this.text = text; this.bold = bold; this.next(); }
  next() { this.page = this.doc.addPage([W, H]); this.pages.push(this.page); this.y = H - M; }
  room(h: number) { if (this.y - h < M + 26) this.next(); }
  lines(value: string, size: number, width: number, face: Face): string[] {
    const out: string[] = [];
    for (const para of value.replace(/\r/g, "").split("\n")) {
      let line = "";
      for (const w of safe(para, face).split(/ +/)) {
        let part = w;
        while (face.font.widthOfTextAtSize(part, size) > width) { // a word longer than the line is cut
          let n = part.length; while (n > 1 && face.font.widthOfTextAtSize(part.slice(0, n), size) > width) n -= 1;
          if (line) { out.push(line); line = ""; } out.push(part.slice(0, n)); part = part.slice(n);
        }
        const next = line ? `${line} ${part}` : part;
        if (face.font.widthOfTextAtSize(next, size) > width && line) { out.push(line); line = part; } else line = next;
      }
      out.push(line);
    }
    return out;
  }
  write(value: string, { size = 9.5, bold = false, soft = false, x = M, width = W - M - x, gap = 4 }: { size?: number; bold?: boolean; soft?: boolean; x?: number; width?: number; gap?: number } = {}) {
    const face = bold ? this.bold : this.text, step = size * 1.4;
    for (const l of this.lines(value, size, width, face)) { this.room(step); this.y -= step; this.page.drawText(l, { x, y: this.y + step * 0.28, size, font: face.font, color: soft ? SOFT : INK }); }
    this.y -= gap;
  }
  rule(gap = 8) { this.room(gap); this.y -= gap / 2; this.page.drawLine({ start: { x: M, y: this.y }, end: { x: W - M, y: this.y }, thickness: 0.6, color: LINE }); this.y -= gap / 2; }
  head(value: string) { this.room(46); this.y -= 6; this.write(value, { size: 11.5, bold: true, gap: 3 }); }
  /** Two columns of facts; an empty one is left out. */
  facts(rows: [string, string | null | undefined][]) {
    const shown = rows.filter((r): r is [string, string] => !!r[1]), col = (W - 2 * M - 16) / 2;
    for (let i = 0; i < shown.length; i += 2) {
      const pair = shown.slice(i, i + 2).map(([k, v]) => ({ k, v: this.lines(v, 9.5, col - 92, this.text) })), h = Math.max(...pair.map((p) => p.v.length)) * 13.3 + 2;
      this.room(h);
      pair.forEach((p, n) => { const x = M + n * (col + 16); this.page.drawText(safe(p.k, this.text), { x, y: this.y - 10, size: 8.5, font: this.text.font, color: SOFT }); p.v.forEach((l, j) => this.page.drawText(l, { x: x + 92, y: this.y - 10 - j * 13.3, size: 9.5, font: this.text.font, color: INK })); });
      this.y -= h;
    }
    this.y -= 4;
  }
  finish(foot: string) {
    this.pages.forEach((p, i) => { p.drawLine({ start: { x: M, y: M + 12 }, end: { x: W - M, y: M + 12 }, thickness: 0.6, color: LINE });
      const right = `Page ${i + 1} of ${this.pages.length}`, size = 7.5, w = this.text.font.widthOfTextAtSize(right, size);
      this.lines(foot, size, W - 2 * M - w - 12, this.text).slice(0, 2).forEach((l, n) => p.drawText(l, { x: M, y: M + 1 - n * 9, size, font: this.text.font, color: SOFT }));
      p.drawText(right, { x: W - M - w, y: M + 1, size, font: this.text.font, color: SOFT }); });
  }
}
async function sheet(title: string, sub: string, fonts: FontLoader): Promise<Sheet> {
  const doc = await PDFDocument.create();
  doc.setTitle(title); doc.setCreator(brandText("Skyline")); doc.setAuthor(brandText("Skyline Institute of Technology"));
  let text: Face, bold: Face;
  try {
    doc.registerFontkit(fontkit);
    const [a, b] = await Promise.all([fonts("Inter-400"), fonts("Inter-700")]);
    const made = async (x: Uint8Array): Promise<Face> => { const font = await doc.embedFont(x, { subset: true }); return { font, has: new Set(font.getCharacterSet()) }; };
    text = await made(a); bold = await made(b);
  } catch { text = { font: await doc.embedFont(StandardFonts.Helvetica), has: null }; bold = { font: await doc.embedFont(StandardFonts.HelveticaBold), has: null }; } // the export never fails for a font
  const s = new Sheet(doc, text, bold);
  s.page.drawRectangle({ x: M, y: H - M - 2, width: 34, height: 3, color: BRAND }); s.y -= 10;
  s.write(brandText("Skyline Institute of Technology"), { size: 8.5, soft: true, gap: 0 }); s.write(title, { size: 17, bold: true, gap: 2 }); s.write(sub, { soft: true, gap: 6 }); s.rule();
  return s;
}
const caseFacts = (c: CaseFull): [string, string | null][] => [["Student", c.student], ["Student ID", c.studentNumber], ["Course", [c.courseCode, c.course].filter(Boolean).join(" ")], ["Qualification", [c.qualificationStatus, c.qualificationStart ? `starts ${dayText(c.qualificationStart)}` : ""].filter(Boolean).join(", ")],
  ["Area", areasText(c.areas)], ["How raised", RAISED[c.raisedHow] ?? c.raisedHow], ["Date raised", dayText(c.raisedOn)], ["Status", STATUS_WORD[c.status]], ["Staff member", c.assignedName ?? "Nobody yet"], ["Priority", PRIORITY_WORD[c.priority]],
  ["Follow-up", dayText(c.followUpOn)], ["Closed", c.closedOn ? `${dayText(c.closedOn)}${c.closedBy ? ` by ${c.closedBy}` : ""}` : ""], ["Payment plan", c.paymentPlan]];
const foot = (d: ExportData, filters: string) => brandText(`Filters: ${filters}. Created ${timeText(d.at)} (Melbourne) by ${d.by}. Export ${d.exportId}.`);

/** The register: every case that the filters leave, with the support provided and the outcome. */
export async function registerPdf(d: ExportData, filters: Filters, fonts: FontLoader = siteFonts): Promise<Uint8Array> {
  const words = filterWords(filters), n = d.cases.length;
  const s = await sheet("Student Support Register", brandText(`${n} case${n === 1 ? "" : "s"}. ${words}. Created ${timeText(d.at)} (Melbourne) by ${d.by}.`), fonts);
  if (!n) s.write("No case matches these filters.");
  d.cases.forEach((c, i) => {
    if (i) s.rule(12);
    s.room(120); s.write(`${c.caseNo}  ${c.student}`, { size: 11.5, bold: true, gap: 3 }); s.facts(caseFacts(c).slice(1));
    s.write("Support need", { size: 8.5, soft: true, gap: 0 }); s.write(c.need);
    const done = c.entries.filter((e) => e.kind === "support" && !e.replaced);
    s.write("Support provided", { size: 8.5, soft: true, gap: 0 }); if (!done.length) s.write("Nothing recorded yet."); done.forEach((e) => s.write(`${dayText(e.on)}, ${e.by ?? "Staff"}: ${e.body}`, { gap: 2 }));
    if (c.outcome) { s.y -= 2; s.write("Outcome", { size: 8.5, soft: true, gap: 0 }); s.write(c.outcome); }
    const files = c.entries.filter((e) => !e.replaced).flatMap((e) => e.attachments.map((a) => a.name)), links = c.links.filter((l) => !l.removedAt);
    if (links.length || files.length) s.write([links.length ? `Communications: ${links.map((l) => l.ref ?? `${SOURCE_WORD[l.source]} ${dayText(l.at)}`).join(", ")}` : "", files.length ? `Files: ${files.join(", ")}` : ""].filter(Boolean).join(". "), { size: 8.5, soft: true });
  });
  s.finish(foot(d, words));
  return s.doc.save();
}

/** One case with everything in it. */
export async function casePdf(d: ExportData, fonts: FontLoader = siteFonts): Promise<Uint8Array> {
  const c = d.cases[0], s = await sheet(`Student Support case ${c.caseNo}`, brandText(`${c.student}${c.studentNumber ? ` (${c.studentNumber})` : ""}. Created ${timeText(d.at)} (Melbourne) by ${d.by}.`), fonts);
  s.facts([...caseFacts(c), ["Created", `${timeText(c.createdAt)}${c.createdBy ? ` by ${c.createdBy}` : ""}`]]);
  s.head("Support need"); s.write(c.need);
  if (c.outcome) { s.head(c.status === "closed" ? "Outcome" : "Outcome of the earlier closing"); s.write(c.outcome); s.write(c.outcomeShared ? "Shared with the student." : "Not shared with the student.", { size: 8.5, soft: true }); }
  s.head("Support provided and notes");
  if (!c.entries.length) s.write("Nothing recorded yet.");
  c.entries.forEach((e) => {
    s.room(34); s.write(`${dayText(e.on)}  ${e.kind === "note" ? "Internal note" : "Support provided"}${e.replaced ? " (corrected later)" : ""}`, { bold: true, gap: 0 }); s.write(e.body, { gap: 1 });
    s.write([`${e.by ?? "Staff"}, ${timeText(e.at)}`, e.kind === "support" ? (e.shared ? "shared with the student" : "not shared") : "", e.reason ? `correction: ${e.reason}` : "", e.attachments.length ? `files: ${e.attachments.map((a) => a.name).join(", ")}` : ""].filter(Boolean).join("; "), { size: 8.5, soft: true, gap: 7 });
  });
  s.head("Linked communications");
  if (!c.links.length) s.write("None.");
  c.links.forEach((l) => {
    s.room(34); s.write(`${timeText(l.at)}  ${SOURCE_WORD[l.source]}${l.ref ? ` ${l.ref}` : ""}: ${l.subject}`, { bold: true, gap: 0 });
    if (l.removedAt) s.write(`Taken off ${timeText(l.removedAt)} by ${l.removedBy ?? "staff"}: ${l.removedReason}`, { size: 8.5, soft: true, gap: 1 });
    if (l.messages) l.messages.filter((m) => m.kind !== "event").forEach((m) => { s.write(m.body, { gap: 0 }); s.write([`${m.by}, ${timeText(m.at)}`, m.internal ? "internal note" : m.fromStaff ? "from staff" : "from the student", m.attachments.length ? `files: ${m.attachments.map((a) => a.name).join(", ")}` : ""].filter(Boolean).join("; "), { size: 8.5, soft: true, gap: 5 }); });
    else { s.write(l.body || "No words were kept for this one.", { gap: 0 }); s.write(`${l.direction === "in" ? "From" : "Sent by"} ${l.sender ?? brandText("Skyline")}`, { size: 8.5, soft: true, gap: 5 }); }
  });
  s.head("Full history");
  c.history.forEach((h) => { s.room(30); s.write(`${timeText(h.at)}  ${h.action}`, { bold: true, gap: 0 }); const lines = changeLines(h); if (lines.length) s.write(lines.join("\n"), { size: 9, gap: 0 }); s.write([h.by ?? brandText("Skyline"), h.reason ? `reason: ${h.reason}` : ""].filter(Boolean).join("; "), { size: 8.5, soft: true, gap: 6 }); });
  s.finish(foot(d, `Case ${c.caseNo}`));
  return s.doc.save();
}
