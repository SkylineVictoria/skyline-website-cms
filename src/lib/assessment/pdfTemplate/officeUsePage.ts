// ASM-OFFICE-USE (owner, 2026-12-01): the Office use page added to a final workbook once an Admin has completed office use: the final
// attempt and marking dates, who completed it (name, initials, signature) and the office-use date. Results without office use (all
// earlier ones) are drawn as before.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";

export interface OfficeUsePdf {
  initials: string | null; doneName: string | null; officeDate: string | null; doneAt: string | null; signaturePng: string | null; outcome: "C" | "NYC" | string;
  attempts: { attemptNo: number; outcome: string | null; attemptOn: string | null; markedOn: string | null; markedBy: string | null }[];
  /** ASM-ATTEMPT-DATE-RULES (owner 2026-12-03): dates were corrected after the newest stored office-use copy: a new copy is due. */
  copyDue?: { reason: string | null; at: string; by: string | null } | null;
}
const day = (v: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(v ?? "");
  return m ? `${m[3]}/${m[2]}/${m[1]}` : "";
};

export async function appendOfficeUsePage(bytes: Uint8Array, office: OfficeUsePdf, meta: { student?: string; unit?: string }): Promise<Uint8Array> {
  const doc = await PDFDocument.load(bytes, { updateMetadata: false });
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const bold = await doc.embedFont(StandardFonts.HelveticaBold);
  const first = doc.getPage(0);
  const { width, height } = first.getSize();
  const page = doc.addPage([width, height]);
  const ink = rgb(0.1, 0.1, 0.12);
  const muted = rgb(0.35, 0.35, 0.4);
  let y = height - 64;
  const x = 56;
  page.drawText("Office use", { x, y, size: 18, font: bold, color: ink });
  y -= 22;
  // rule-policy: technical asm-office-use ASM-OFFICE-USE (owner 2026-12-01): the printed office-use statement; no value of its own.
  page.drawText("The result below was checked and recorded by the office.", { x, y, size: 10, font, color: muted });
  y -= 28;
  const line = (label: string, value: string) => { page.drawText(label, { x, y, size: 10, font: bold, color: ink }); page.drawText(value, { x: x + 150, y, size: 10, font, color: ink }); y -= 18; };
  if (meta.student) line("Student", meta.student);
  if (meta.unit) line("Unit", meta.unit);
  line("Result", office.outcome === "C" ? "Competent" : "Not Yet Competent");
  y -= 8;
  page.drawText("Final dates", { x, y, size: 12, font: bold, color: ink });
  y -= 18;
  const cols = [x, x + 70, x + 200, x + 330];
  ["Attempt", "Attempt date", "Marking date", "Marked by"].forEach((h, i) => page.drawText(h, { x: cols[i], y, size: 9, font: bold, color: muted }));
  y -= 4;
  page.drawLine({ start: { x, y }, end: { x: width - x, y }, thickness: 0.5, color: muted });
  y -= 14;
  for (const a of office.attempts) {
    const cells = [String(a.attemptNo), day(a.attemptOn), day(a.markedOn), a.markedBy ?? ""];
    cells.forEach((c, i) => page.drawText(c, { x: cols[i], y, size: 10, font, color: ink }));
    y -= 16;
  }
  y -= 18;
  line("Completed by", `${office.doneName ?? ""}${office.initials ? ` (${office.initials})` : ""}`);
  line("Office-use date", day(office.officeDate));
  y -= 6;
  page.drawText("Signature", { x, y, size: 10, font: bold, color: ink });
  if (office.signaturePng) {
    const png = office.signaturePng.replace(/^data:image\/png;base64,/, "");
    try {
      const img = await doc.embedPng(Uint8Array.from(atob(png), (c) => c.charCodeAt(0)));
      const w = 180; const h = (img.height / img.width) * w;
      page.drawImage(img, { x: x + 150, y: y - h + 10, width: w, height: h });
      y -= h;
    } catch { /* an unreadable signature leaves the line empty */ }
  }
  return new Uint8Array(await doc.save());
}
