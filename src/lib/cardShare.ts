// CARD-SHARE (owner 2026-12-23: "we cant send link it should send ask book meeting and card like this"): sharing a business card sends a
// picture of the card (logo, name, title, phones, email, "Book a meeting" and a QR to the card) with a message without links
// (SHARE-CARDS): the QR opens the card page. Built in the browser on a canvas; the logo is left out when its server does not allow it to be drawn.
import { otherRto } from "@/lib/rto";
import { ownColour } from "./ownColour";
import { formatPhone } from "../../supabase/functions/_shared/validation/phone";
import { hoursText } from "./cardHours";
import { bookingAddress, type MyCard } from "./businessCard";

/** The booking link the card shows (the person's own link, else their Skyline booking page), or "" when booking is not shown. */
// rule-policy: technical card-share 2026-12-23 owner (CARD-SHARE): a shared card carries the booking link only when the card shows booking; no configurable value.
export const cardBookingLink = (c: MyCard) => (c.show.booking ? (c.values.bookingUrl || (c.values.booking ? bookingAddress(c.values.booking) : "")) : "");

/** The message sent with the picture; the card's page and booking are behind the QR code, never as links (SHARE-CARDS). */
export const cardShareText = (c: MyCard): string => {
  // rule-policy: technical card-share 2026-12-23 owner (CARD-SHARE): the words of a shared card; no configurable value.
  const what = cardBookingLink(c) ? "save my contact or book a meeting" : "save my contact";
  return `${c.name}, ${c.title}\n${c.institution.name}\nScan the code on the card to ${what}.`;
};

const loadImage = (src: string) => new Promise<HTMLImageElement | null>((resolve) => {
  const img = new Image(); img.crossOrigin = "anonymous"; img.onload = () => resolve(img); img.onerror = () => resolve(null); img.src = src;
});

/** The card as a 1200 x 675 PNG. */
export async function cardPicture(c: MyCard, qrSvgMarkup: string, logo: string | null): Promise<Blob> {
  const W = 1200, H = 675, cv = document.createElement("canvas"); cv.width = W; cv.height = H;
  const g = cv.getContext("2d")!;
  const orange = ownColour().bg, ink = "#23282D", grey = "#55595E";
  g.fillStyle = "#ffffff"; g.fillRect(0, 0, W, H);
  g.fillStyle = orange; g.fillRect(0, 0, 18, H);
  // logo (left out when it cannot be drawn)
  const logoImg = logo ? await loadImage(logo) : null;
  if (logoImg) {
    const h = 90, w = Math.min(360, (logoImg.width / logoImg.height) * h);
    g.drawImage(logoImg, 70, 60, w, h);
    try { g.getImageData(0, 0, 1, 1); } catch { g.fillStyle = "#ffffff"; g.fillRect(60, 50, 380, 110); }
  } else { g.fillStyle = ink; g.font = "bold 34px Arial, sans-serif"; g.fillText(c.institution.name, 70, 120); }
  // name and title
  g.fillStyle = ink; g.font = "bold 64px Arial, sans-serif"; g.fillText(c.name, 70, 260, 720);
  g.fillStyle = grey; g.font = "34px Arial, sans-serif"; g.fillText(c.title, 70, 310, 720);
  // contact lines
  g.font = "30px Arial, sans-serif"; g.fillStyle = ink;
  const lines = [
    c.show.mobile && c.values.mobile ? `Mobile  ${formatPhone(c.values.mobile)}` : "",
    c.show.office && c.values.office ? `Phone  ${formatPhone(c.values.office)}` : "",
    c.show.email && c.values.email ? c.values.email : "",
  ].filter(Boolean);
  lines.forEach((l, i) => g.fillText(l, 70, 380 + i * 46, 720));
  // Book a meeting
  const book = cardBookingLink(c);
  if (book) {
    const y = 380 + lines.length * 46 + 20;
    g.fillStyle = orange; g.beginPath(); g.roundRect(70, y, 360, 70, 35); g.fill();
    g.fillStyle = otherRto() ? ownColour().ink : "#ffffff"; g.font = "bold 32px Arial, sans-serif"; g.fillText("Book a meeting", 128, y + 46);
    // rule-policy: technical card-share 2026-12-23 owner (CARD-SHARE): how a business card is shared and display; no configurable value.
    const hours = hoursText(c.values.bookingHours).slice(0, 2).join("  ·  ");
    // rule-policy: technical card-share 2026-12-23 owner (CARD-SHARE): how a business card is shared and display; no configurable value.
    if (hours) { g.fillStyle = grey; g.font = "24px Arial, sans-serif"; g.fillText(hours, 70, y + 110, 720); }
  }
  // QR to the card
  const qr = await loadImage(`data:image/svg+xml;charset=utf-8,${encodeURIComponent(qrSvgMarkup)}`);
  if (qr) { g.drawImage(qr, 850, 170, 290, 290); g.fillStyle = grey; g.font = "24px Arial, sans-serif"; g.fillText("Scan for my card", 902, 500); }
  g.fillStyle = grey; g.font = "22px Arial, sans-serif";
  g.fillText([c.institution.rto ? `RTO ${c.institution.rto}` : "", c.institution.cricos ? `CRICOS ${c.institution.cricos}` : ""].filter(Boolean).join("  ·  "), 850, 620);
  return await new Promise<Blob>((resolve, reject) => cv.toBlob((b) => (b ? resolve(b) : reject(new Error("The card picture could not be made."))), "image/png"));
}
