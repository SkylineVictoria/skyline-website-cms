// CERT-CARD (owner 2026-12-23: "make sure it's not links while share, it's getting shared as card"): a certificate is shared as a picture of a
// card (SLIT's logo, the student's name, the qualification, the number) with a QR code that opens SLIT's check page for this document. The
// message sent with it holds no link. Drawn in the browser on a canvas, as the business card (CARD-SHARE).
import { cardLines, unitsOnIt } from "./certificateShareCore";
import { kindName, shareDay, type MyCertificate } from "./certificateShare";
import { verifyCodeOf, verifyUrlFor } from "./certificateIssue";
import { qrSvg, type Institution } from "./digitalId";

const loadImage = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
  const img = new Image(); img.crossOrigin = "anonymous"; img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src;
});

export const cardFileName = (c: { certificateNo: string }) => `${c.certificateNo.replace(/[^A-Za-z0-9-]/g, "")}-card.png`;

/** The card as a 1200 x 675 PNG. */
export async function certificateCard(c: MyCertificate, inst: Institution): Promise<File> {
  const code = await verifyCodeOf(c.id);
  // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): a card is made only with its check code; no configurable value.
  if (!code) throw new Error("This document has no check code yet. Please ask the college.");
  const [logo, qr] = await Promise.all([inst.logo ? loadImage(inst.logo) : null, loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(verifyUrlFor(code)))}`)]);
  if (!qr) throw new Error("The card could not be made. Please try again.");
  const W = 1200, H = 675, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d")!, orange = "#F58220", ink = "#23282D", grey = "#55595E", font = (s: string) => { g.font = `${s} Arial, sans-serif`; };
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
  g.fillStyle = orange; g.fillRect(0, 0, 18, H);
  if (logo?.width) { const k = Math.min(90 / logo.height, 380 / logo.width); g.drawImage(logo, 70, 50, logo.width * k, logo.height * k); }
  else { g.fillStyle = ink; font("bold 34px"); g.fillText(inst.name, 70, 108, 720); }
  g.fillStyle = orange; font("bold 28px"); g.fillText(kindName(c.kind).toUpperCase(), 70, 212, 720);
  g.fillStyle = ink; let size = 60; do font(`bold ${size}px`); while (g.measureText(c.studentName).width > 730 && (size -= 2) > 24); // a long name is written smaller
  g.fillText(c.studentName, 70, 284, 730);
  g.fillStyle = grey; font("28px"); g.fillText(c.kind === "certificate" ? "has completed" : `has achieved ${unitsOnIt(c)} from`, 70, 336, 730);
  g.fillStyle = ink; font("bold 38px");
  const lines = cardLines(`${c.courseCode} ${c.courseName}`, 2, (t) => g.measureText(t).width <= 730);
  lines.forEach((l, i) => g.fillText(l, 70, 392 + i * 48, 730));
  g.fillStyle = grey; font("26px");
  g.fillText(`Issued ${shareDay(c.issuedAt)}`, 70, 540, 730); g.fillText(`No. ${c.certificateNo}`, 70, 576, 730);
  g.fillText([inst.name, inst.rto ? `RTO ${inst.rto}` : "", inst.cricos ? `CRICOS ${inst.cricos}` : ""].filter(Boolean).join("  ·  "), 70, 630, 1060);
  g.drawImage(qr, 850, 190, 290, 290);
  g.textAlign = "center"; g.fillStyle = ink; font("bold 26px"); g.fillText("Scan to check it is real", 995, 516);
  if (c.isTest) {
    g.save(); g.translate(W / 2, H / 2); g.rotate(-0.35); g.globalAlpha = 0.3; g.fillStyle = "#B91C1C"; font("bold 150px"); g.fillText("TEST ONLY", 0, 50); g.restore();
  }
  const blob = await new Promise<Blob | null>((resolve) => cv.toBlob(resolve, "image/png"));
  if (!blob) throw new Error("The card could not be made. Please try again.");
  return new File([blob], cardFileName(c), { type: "image/png" });
}
