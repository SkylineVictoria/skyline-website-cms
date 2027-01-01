// SHARE-CARDS (owner 2026-12-23: "check whole app if links is shared anywhere change it"): one picture card for everything people send to
// each other (certificate, booking page, pay page, class group): SLIT's logo, a heading, the words, and a QR code that opens the page. The
// address is only inside the code, never in the words. Drawn in the browser on a canvas; a logo that cannot be drawn is left out.
import { brandText } from "./brandText";
import { ownColour } from "./ownColour";
import { cardLines } from "./certificateShareCore";
import { qrSvg, type Institution } from "./digitalId";

export interface ShareCard {
  /** Small orange heading, e.g. "Certificate". */ kind: string;
  /** The big line, e.g. a name; written smaller when it is long. */ title: string;
  /** A small grey line under it. */ lead?: string;
  /** Bold words, two lines at most. */ main?: string;
  /** Small lines at the bottom, two at most. */ details?: string[];
  /** The page the QR code opens. */ url: string;
  /** The words under the QR code. */ scan: string;
  fileName: string; isTest?: boolean;
}

const loadImage = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
  const img = new Image(); img.crossOrigin = "anonymous"; img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src;
});

/** The card as a 1200 x 675 PNG. */
export async function drawShareCard(c: ShareCard, inst: Institution): Promise<File> {
  const failed = "The card could not be made. Please try again.";
  const [logo, qr] = await Promise.all([inst.logo ? loadImage(inst.logo) : null, loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvg(c.url))}`)]);
  if (!qr) throw new Error(failed);
  const W = 1200, H = 675, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d")!, orange = ownColour().bg, ink = "#23282D", grey = "#55595E", font = (s: string) => { g.font = `${s} Arial, sans-serif`; };
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
  g.fillStyle = orange; g.fillRect(0, 0, 18, H);
  if (logo?.width) { const k = Math.min(90 / logo.height, 380 / logo.width); g.drawImage(logo, 70, 50, logo.width * k, logo.height * k); }
  else { g.fillStyle = ink; font("bold 34px"); g.fillText(inst.name, 70, 108, 720); }
  g.fillStyle = orange; font("bold 28px"); g.fillText(c.kind.toUpperCase(), 70, 212, 720);
  g.fillStyle = ink; let size = 60; do font(`bold ${size}px`); while (g.measureText(c.title).width > 730 && (size -= 2) > 24); // a long name is written smaller
  g.fillText(c.title, 70, 284, 730);
  if (c.lead) { g.fillStyle = grey; font("28px"); g.fillText(c.lead, 70, 336, 730); }
  g.fillStyle = ink; font("bold 38px");
  if (c.main) cardLines(c.main, 2, (t) => g.measureText(t).width <= 730).forEach((l, i) => g.fillText(l, 70, 392 + i * 48, 730));
  g.fillStyle = grey; font("26px");
  (c.details ?? []).slice(0, 2).forEach((l, i) => g.fillText(l, 70, 540 + i * 36, 730));
  g.fillText([inst.name, inst.rto ? `RTO ${inst.rto}` : "", inst.cricos ? `CRICOS ${inst.cricos}` : ""].filter(Boolean).join("  ·  "), 70, 630, 1060);
  g.drawImage(qr, 850, 190, 290, 290);
  g.textAlign = "center"; g.fillStyle = ink; font("bold 26px"); g.fillText(c.scan, 995, 516, 330);
  if (c.isTest) {
    g.save(); g.translate(W / 2, H / 2); g.rotate(-0.35); g.globalAlpha = 0.3; g.fillStyle = "#B91C1C"; font("bold 150px"); g.fillText("TEST ONLY", 0, 50); g.restore();
  }
  const blob = await new Promise<Blob | null>((resolve) => cv.toBlob(resolve, "image/png"));
  if (!blob) throw new Error(failed);
  return new File([blob], `${c.fileName.replace(/[^A-Za-z0-9 -]/g, "").trim() || brandText("Skyline")}-card.png`, { type: "image/png" });
}
