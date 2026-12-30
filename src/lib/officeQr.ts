// OFFICE-QR (owner 2026-12-24): the A4 poster of an office's QR code, to print and put on the wall.
// rule-policy: technical office-qr 2026-12-24 owner (OFFICE-QR): the poster's layout; no configurable value.
import { brandText } from "./brandText";
import { PDFDocument, StandardFonts, rgb } from "pdf-lib";
import { drawQr, fit } from "./digitalId";
import { officeName, type OfficeCode } from "./attendance";

export async function officePoster(c: OfficeCode): Promise<Blob> {
  const pdf = await PDFDocument.create(), W = 595.28, H = 841.89;
  pdf.setTitle(`Office QR ${c.division}`); pdf.setProducer(brandText("Skyline"));
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold), regular = await pdf.embedFont(StandardFonts.Helvetica), page = pdf.addPage([W, H]);
  const line = (text: string, y: number, size: number, font = regular) => { const t = fit(font, text.replace(/[^\x20-\x7E\xA0-\xFF]/g, "-"), size, W - 80); page.drawText(t, { x: (W - font.widthOfTextAtSize(t, size)) / 2, y, size, font, color: rgb(0.14, 0.16, 0.18) }); };
  line("Scan to punch in", H - 120, 44, bold);
  line(officeName(c.division), H - 165, 24);
  drawQr(page, c.link, (W - 400) / 2, 215, 400);
  line("1. Open your phone camera and point it at the code.", 170, 17);
  line("2. Open the link. Sign in the first time.", 144, 17);
  line("3. Allow location. You are punched in.", 118, 17);
  line("To punch out, scan again and press Punch out.", 78, 15, bold);
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
