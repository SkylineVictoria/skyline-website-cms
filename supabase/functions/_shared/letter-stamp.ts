// STUDENT-LETTERS (owner 2026-12-23): the letter number and a QR to the public check page, stamped on the first page of a requested letter
// before it is signed. Runtime-neutral (Deno and the browser) so scripts/test-student-letters.ts decodes it offline.
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import qrcode from "qrcode-generator";

export const letterCheckAddress = (origin: string, code: string) => `${origin.replace(/\/+$/, "")}/check-letter/${encodeURIComponent(code)}`;

// rule-policy: technical student-letters 2026-12-23 owner (STUDENT-LETTERS): every requested letter carries its number and a QR to the public check; no configurable value.
export async function stampLetter(pdfBytes: Uint8Array, letterNo: string, checkUrl: string): Promise<Uint8Array> {
  const doc = await PDFDocument.load(pdfBytes);
  const page = doc.getPage(0);
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const { width } = page.getSize();
  const qr = qrcode(0, "M");
  qr.addData(checkUrl);
  qr.make();
  const n = qr.getModuleCount(), quiet = 2, size = 62, cell = size / (n + quiet * 2);
  const x = width - 36 - size, y = 36;
  page.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.isDark(r, c)) page.drawRectangle({ x: x + (c + quiet) * cell, y: y + size - (r + quiet + 1) * cell, width: cell + 0.05, height: cell + 0.05, color: rgb(0, 0, 0) });
  }
  const lines = [`Letter no. ${letterNo}`, "Scan to check this letter"];
  lines.forEach((t, i) => page.drawText(t, { x: x + size - font.widthOfTextAtSize(t, 6.5), y: y - 8 - i * 8, size: 6.5, font, color: rgb(0.25, 0.25, 0.27) }));
  return await doc.save();
}
