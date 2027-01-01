// BUSINESS-CARD (owner 2026-12-23: "yes build business card"; spec DIGITAL-CARDS section 4): a staff member's shareable business card.
// The database decides who has a card and what the public page may show (business_card_*); the public page reads it through the
// digital-id-check function ({ card }), which sends only the fields the person turned on.
import { brandText } from "./brandText";
import { otherRto } from "@/lib/rto";
import { ownColour } from "./ownColour";
import { PDFDocument, StandardFonts, rgb, type PDFImage } from "pdf-lib";
import { supabase } from "@/pages/admin/lib/supabase";
import { MM, bytesOf, drawQr, fit, type Institution, type PhotoSource } from "@/lib/digitalId";

export type CardInstitution = { name: string; phone: string; email: string; address: string; website: string; rto: string; cricos: string };
import type { CardHour } from "@/lib/cardHours";
export { hoursText, type CardHour } from "@/lib/cardHours";
export type CardShow = { photo: boolean; office: boolean; email: boolean; whatsapp: boolean; booking: boolean; mobile: boolean };
export type MyCard = {
  // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  profile: string; on: boolean; why: string | null; trainer: boolean; adminState: "on" | "off" | null; adminReason: string | null;
  slug: string; name: string; title: string; institution: CardInstitution;
  values: { photo: boolean; office: string | null; officeOwn: string | null; email: string | null; whatsapp: string | null; mobile: string | null; booking: string | null;
    cardName?: string | null; cardTitle?: string | null; cardEmail?: string | null; staffName?: string; staffEmail?: string | null;
    bookingUrl?: string | null; bookingHours?: CardHour[] };
  show: CardShow; photoSource: PhotoSource;
  history?: { action: string; reason: string | null; at: string; by: string }[];
};
export type PublicCard = { active: true; name: string; title: string; institution: CardInstitution; photo?: string | null; office?: string; email?: string;
  // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
  whatsapp?: string; mobile?: string; booking?: string; bookingUrl?: string; bookingHours?: CardHour[] } | { active: false; busy?: boolean; institution?: CardInstitution };

const fail = (e: { message?: string } | null, fallback: string) => new Error(e?.message || fallback);

export async function cardMine(): Promise<MyCard | null> {
  // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  const { data, error } = await supabase.rpc("business_card_mine");
  if (error) throw fail(error, "Your business card could not be opened.");
  return (data as MyCard | null) ?? null;
}
export type CardInput = { show?: Partial<CardShow>; officePhone?: string; whatsapp?: string; name?: string; title?: string; email?: string; bookingUrl?: string };
export async function cardSave(input: CardInput): Promise<MyCard> {
  const { data, error } = await supabase.rpc("business_card_save", { p: input });
  if (error) throw fail(error, "Your card could not be saved.");
  return data as MyCard;
}
/** BUSINESS-CARD-ADMIN-EDIT: an admin edits a staff member's card (card-only name, title, email; blank = from the staff record). */
export async function cardAdminSave(profile: string, input: CardInput): Promise<MyCard> {
  // rule-policy: technical business-card-admin-edit 2026-12-23 owner (BUSINESS-CARD-ADMIN-EDIT): business card editor fields and display; no configurable value.
  const { data, error } = await supabase.rpc("business_card_admin_save", { p_profile: profile, p: input });
  if (error) throw fail(error, "The card could not be saved.");
  return data as MyCard;
}

export async function cardAdminGet(profile: string): Promise<MyCard> {
  // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  const { data, error } = await supabase.rpc("business_card_admin_get", { p_profile: profile });
  if (error) throw fail(error, "The card could not be opened.");
  return data as MyCard;
}
// rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
export async function cardAdminSet(profile: string, state: "on" | "off" | "default", reason: string): Promise<MyCard> {
  // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  const { data, error } = await supabase.rpc("business_card_admin_set", { p_profile: profile, p_state: state, p_reason: reason });
  if (error) throw fail(error, "The card could not be changed.");
  return data as MyCard;
}
export async function cardAdminList(): Promise<Record<string, boolean>> {
  // rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): business card screens, fields and display; no configurable value.
  const { data, error } = await supabase.rpc("business_card_admin_list");
  if (error) throw fail(error, "The cards could not be loaded.");
  return (data ?? {}) as Record<string, boolean>;
}
export async function cardPublic(slug: string): Promise<PublicCard> {
  const { data, error } = await supabase.functions.invoke("digital-id-check", { body: { card: slug } });
  if (error) throw fail(error, "This card could not be opened now. Please try again.");
  return data as PublicCard;
}

export const cardAddress = (slug: string, origin = window.location.origin) => `${origin}/card/${encodeURIComponent(slug)}`;
export const bookingAddress = (handle: string, origin = window.location.origin) => `${origin}/book/${encodeURIComponent(handle)}`;
export const telHref = (n: string) => `tel:${n.replace(/[^0-9+]/g, "")}`;
/** wa.me needs the international number without + (an Australian 04.. mobile becomes 614..). */
export const waHref = (n: string) => { const d = n.replace(/[^0-9]/g, ""); return `https://wa.me/${d.startsWith("0") ? `61${d.slice(1)}` : d}`; };

/** The phone-contact file (.vcf, vCard 3.0, opens on iPhone and Android) with only the public card's fields. */
export function cardVcf(c: Extract<PublicCard, { active: true }>, url: string): string {
  const esc = (s: string | null | undefined) => (s ?? "").replace(/\\/g, "\\\\").replace(/\n/g, "\\n").replace(/([,;])/g, "\\$1");
  const parts = c.name.trim().split(/\s+/); const last = parts.length > 1 ? parts.pop()! : ""; const first = parts.join(" ");
  const lines = ["BEGIN:VCARD", "VERSION:3.0", `N:${esc(last)};${esc(first)};;;`, `FN:${esc(c.name)}`, `ORG:${esc(c.institution.name)}`, `TITLE:${esc(c.title)}`];
  if (c.office) lines.push(`TEL;TYPE=WORK,VOICE:${c.office}`);
  if (c.mobile) lines.push(`TEL;TYPE=CELL:${c.mobile}`);
  if (c.whatsapp && c.whatsapp !== c.mobile) lines.push(`TEL;TYPE=CELL,WHATSAPP:${c.whatsapp}`);
  if (c.email) lines.push(`EMAIL;TYPE=WORK,INTERNET:${c.email}`);
  if (c.institution.address) lines.push(`ADR;TYPE=WORK:;;${esc(c.institution.address)};;;;`);
  lines.push(`URL:${url}`, "END:VCARD");
  return lines.join("\r\n") + "\r\n";
}

/** An email signature (HTML, pasted into Outlook or Gmail) with the card's shown fields and a link to the card. */
export function cardSignature(c: MyCard, url: string): { html: string; text: string } {
  const e = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
  const rows: string[] = [];
  if (c.show.office && c.values.office) rows.push(`Phone ${e(c.values.office)}`);
  if (c.show.mobile && c.values.mobile) rows.push(`Mobile ${e(c.values.mobile)}`);
  if (c.show.email && c.values.email) rows.push(`<a href="mailto:${e(c.values.email)}" style="color:${ownColour().onWhite}">${e(c.values.email)}</a>`);
  const html = `<table cellpadding="0" cellspacing="0" style="font-family:Arial,sans-serif;font-size:13px;color:#23282D;border-left:3px solid ${ownColour().bg};padding-left:10px">`
    + `<tr><td><strong style="font-size:15px">${e(c.name)}</strong><br>${e(c.title)}<br>${e(c.institution.name)}</td></tr>`
    + `<tr><td style="padding-top:4px">${rows.join(" &middot; ")}</td></tr>`
    + (c.institution.address ? `<tr><td style="color:#55595E">${e(c.institution.address)}</td></tr>` : "")
    + `<tr><td style="padding-top:4px"><a href="${e(url)}" style="color:${ownColour().onWhite};font-weight:bold">My business card</a>`
    + (c.institution.rto ? `<span style="color:#55595E"> &middot; RTO ${e(c.institution.rto)}${c.institution.cricos ? ` &middot; CRICOS ${e(c.institution.cricos)}` : ""}</span>` : "") + `</td></tr></table>`;
  const text = [c.name, c.title, c.institution.name, ...rows.map((r) => r.replace(/<[^>]+>/g, "")), url].join("\n");
  return { html, text };
}

// ------------------------------------------------------------------------------------------------ printed card
// rule-policy: technical business-card 2026-12-23 owner (BUSINESS-CARD): a printed card is 90 x 55 mm with 3 mm bleed, front and back; no configurable value.
const BLEED = 3 * MM, W = 90 * MM + 2 * BLEED, H = 55 * MM + 2 * BLEED;
const paint = (hex: string) => rgb(...([1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]));
const INK = rgb(0.14, 0.16, 0.18), GREY = rgb(0.23, 0.24, 0.25);

/** Front (logo, name, title, shown phone and email, QR to the card) and back (SLIT name, address, website, RTO and CRICOS from Website Settings). */
export async function buildBusinessCardPdf(c: MyCard, inst: Institution | null, origin = window.location.origin): Promise<Blob> {
  const ORANGE = otherRto() ? paint(ownColour().bg) : rgb(0.96, 0.51, 0.13), BACK = otherRto() ? paint(ownColour().ink) : INK;
  const pdf = await PDFDocument.create();
  pdf.setTitle(`Business card ${c.name}`);
  pdf.setProducer(brandText("Skyline"));
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold), regular = await pdf.embedFont(StandardFonts.Helvetica);
  let logo: PDFImage | null = null;
  if (inst?.logo) {
    const l = await bytesOf(inst.logo);
    try { logo = l?.type === "png" ? await pdf.embedPng(l.bytes) : l?.type === "jpeg" ? await pdf.embedJpg(l.bytes) : null; } catch { logo = null; }
  }
  const x0 = BLEED + 5 * MM, top = H - BLEED - 5 * MM;
  // front
  const f = pdf.addPage([W, H]);
  f.drawRectangle({ x: 0, y: 0, width: W, height: H, color: rgb(1, 1, 1) });
  f.drawRectangle({ x: 0, y: 0, width: W, height: BLEED + 2.2 * MM, color: ORANGE });
  if (logo) {
    const lh = 9 * MM, lw = Math.min(42 * MM, logo.width * (lh / logo.height));
    f.drawImage(logo, { x: x0, y: top - lw * (logo.height / logo.width), width: lw, height: lw * (logo.height / logo.width) });
  } else f.drawText(fit(bold, c.institution.name, 9, 50 * MM), { x: x0, y: top - 6 * MM, size: 9, font: bold, color: INK });
  const qs = 21 * MM, qx = W - BLEED - 5 * MM - qs, qy = BLEED + 6 * MM;
  drawQr(f, cardAddress(c.slug, origin), qx, qy, qs);
  const tw = qx - x0 - 3 * MM;
  const lines: string[] = [];
  if (c.show.office && c.values.office) lines.push(c.values.office);
  if (c.show.mobile && c.values.mobile) lines.push(c.values.mobile);
  if (c.show.email && c.values.email) lines.push(c.values.email);
  let y = qy + lines.length * 3.6 * MM + 9.5 * MM;
  f.drawText(fit(bold, c.name, 12, tw), { x: x0, y, size: 12, font: bold, color: INK });
  f.drawText(fit(regular, c.title, 7.5, tw), { x: x0, y: y - 4.4 * MM, size: 7.5, font: regular, color: GREY });
  y -= 9.5 * MM;
  for (const l of lines) { f.drawText(fit(regular, l, 7, tw), { x: x0, y, size: 7, font: regular, color: INK }); y -= 3.6 * MM; }
  // back
  const b = pdf.addPage([W, H]);
  b.drawRectangle({ x: 0, y: 0, width: W, height: H, color: ORANGE });
  const name = c.institution.name || inst?.name || "";
  const words = name.split(/\s+/); let l1 = "", l2 = "";
  for (const w of words) { if (!l2 && bold.widthOfTextAtSize(`${l1} ${w}`.trim(), 15) < 70 * MM) l1 = `${l1} ${w}`.trim(); else l2 = `${l2} ${w}`.trim(); }
  b.drawText(l1, { x: x0, y: top - 6 * MM, size: 15, font: bold, color: BACK });
  if (l2) b.drawText(fit(bold, l2, 15, 78 * MM), { x: x0, y: top - 12 * MM, size: 15, font: bold, color: BACK });
  const addr = [...(c.institution.address || inst?.address || "").split(/,\s*/).filter(Boolean).slice(0, 3), (c.institution.website || "").replace(/^https?:\/\//, "").replace(/\/$/, "")].filter(Boolean);
  let ay = BLEED + 5 * MM + (addr.length - 1) * 3.4 * MM;
  for (const l of addr) { b.drawText(fit(regular, l, 7, 50 * MM), { x: x0, y: ay, size: 7, font: regular, color: BACK }); ay -= 3.4 * MM; }
  const right = [c.institution.rto ? `RTO ${c.institution.rto}` : "", c.institution.cricos ? `CRICOS ${c.institution.cricos}` : ""].filter(Boolean);
  let ry = BLEED + 5 * MM + (right.length - 1) * 3.4 * MM;
  for (const l of right) { b.drawText(l, { x: W - BLEED - 5 * MM - regular.widthOfTextAtSize(l, 7), y: ry, size: 7, font: regular, color: BACK }); ry -= 3.4 * MM; }
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
