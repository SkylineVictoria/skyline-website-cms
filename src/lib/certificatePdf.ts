/**
 * CERT-TEMPLATES (owner 2026-12-22: "create something like myequals edu.au so I can generate certificate like this for students";
 * "Create templates for cert like flyer in course"): the Certificate / Statement of Attainment PDF: page 1 the testamur, then the record
 * of results (continued over more pages for a long unit list). A template (cms_certificate_templates) only sets the design: layout,
 * colours, signatory and signature, logos, QR and contact footer. The facts (student, qualification, units, outcomes, dates, number,
 * RTO code, AQF wording) always come from the record and are always printed. Pure: fonts and images come in as bytes, so the same builder
 * runs in the browser and in tests.
 */
import { rtoZone } from "./brandText";
import { PDFDocument, rgb, degrees, type PDFFont, type PDFImage, type PDFPage, type RGB } from "pdf-lib";
import fontkit from "@pdf-lib/fontkit";
import qrcode from "qrcode-generator";

// rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
export type CertificateLayout = "classic" | "modern" | "formal" | "minimal";
export const CERTIFICATE_LAYOUTS: { id: CertificateLayout; label: string; hint: string }[] = [
  { id: "classic", label: "Classic border", hint: "Double frame, centred serif title, the traditional testamur." },
  { id: "modern", label: "Modern band", hint: "A coloured band down the left, clean sans-serif type." },
  { id: "formal", label: "Formal gold", hint: "Gold corners and a seal, serif throughout." },
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  { id: "minimal", label: "Minimal", hint: "White page, one accent line, left-aligned." },
];

export interface CertImage { bytes: Uint8Array; type: "png" | "jpg" }
export interface CertUnit { code: string; name: string; outcome: string | null; date: string | null }
export interface CertificateData {
  kind: "certificate" | "statement";
  certificateNo: string; studentName: string; studentId: string | null;
  courseCode: string; courseName: string; units: CertUnit[];
  /** ISO date or timestamp of issue. */
  issuedAt: string;
  /** The public verification address printed as a QR code; null = no QR. */
  verifyUrl: string | null;
  /** CERT-VERIFY: the public verification code (checked on /verify); printed on every page when present. */
  verifyCode?: string | null;
  /** A specimen (template preview) is watermarked so it can never pass as an issued document. */
  specimen?: boolean;
  /** CERT-CHOOSE: the watermark word of a specimen (default SPECIMEN; PREVIEW before a real certificate is issued). */
  watermark?: string;
  /** CERT-TEST-DATA: a test student's document: "TEST" across every page. */
  test?: boolean;
  institution: { name: string; legalName: string | null; address: string | null; phone: string | null; email: string | null; website: string | null; rto: string | null; cricos: string | null; abn: string | null };
}
export interface CertificateDesign {
  layout: CertificateLayout; accent: string | null; dark: string | null;
  signerName: string | null; signerTitle: string | null;
  showLogo: boolean; showQr: boolean; showContact: boolean;
}

const A4 = { w: 595.28, h: 841.89 };
const INK = rgb(0.12, 0.13, 0.17);
const MUTED = rgb(0.4, 0.43, 0.5);
const LINE = rgb(0.86, 0.87, 0.9);
const PAPER = rgb(0.965, 0.97, 0.98);
const WHITE = rgb(1, 1, 1);

const hexColour = (hex: string | null, fallback: RGB): RGB => {
  const m = /^#?([0-9a-f]{6})$/i.exec((hex ?? "").trim());
  if (!m) return fallback;
  const n = parseInt(m[1], 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
};
const tint = (c: RGB, t: number) => rgb(c.red + (1 - c.red) * t, c.green + (1 - c.green) * t, c.blue + (1 - c.blue) * t);

/** The outcome as printed on the record of results: C, CT or RPL-G (AVETMISS 20 / 60 / 51 and the words used on screen). */
export function outcomeLabel(v: string | null): string {
  const s = (v ?? "").trim().toUpperCase();
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): how an achieved outcome is printed (C / CT / RPL-G); no configurable value.
  if (["20", "C", "COMPETENT"].includes(s)) return "C";
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): how an achieved outcome is printed (C / CT / RPL-G); no configurable value.
  if (["60", "CT", "CREDIT TRANSFER", "CREDIT_TRANSFER"].includes(s)) return "CT";
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): how an achieved outcome is printed (C / CT / RPL-G); no configurable value.
  if (["51", "RPL", "RPL-G", "RPL GRANTED", "RPL_GRANTED"].includes(s)) return "RPL-G";
  return s || "-";
}
/** MM/YYYY, as on the record of results. */
export const monthYear = (d: string | null) => {
  const m = /^(\d{4})-(\d{2})/.exec(d ?? "");
  return m ? `${m[2]}/${m[1]}` : "";
};
/** 22 December 2026 (Melbourne). */
export const issueDate = (iso: string) => {
  const d = new Date(/^\d{4}-\d{2}-\d{2}$/.test(iso) ? iso + "T12:00:00+11:00" : iso);
  return Number.isNaN(d.getTime()) ? iso : d.toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: rtoZone() });
};

export function wrap(text: string, font: PDFFont, size: number, width: number): string[] {
  const out: string[] = [];
  for (const para of text.replace(/\r/g, "").split("\n")) {
    let line = "";
    for (const w of para.trim().split(/\s+/).filter(Boolean)) {
      const next = line ? line + " " + w : w;
      if (font.widthOfTextAtSize(next, size) <= width || !line) line = next;
      else { out.push(line); line = w; }
    }
    if (line) out.push(line);
  }
  return out;
}

export async function buildCertificatePdf(data: CertificateData, design: CertificateDesign, assets: {
  sans: Uint8Array; sansBold: Uint8Array; serif: Uint8Array; serifBold: Uint8Array; serifItalic: Uint8Array;
  logo?: CertImage | null; signature?: CertImage | null; nrtLogo?: CertImage | null;
}): Promise<Uint8Array> {
  const pdf = await PDFDocument.create();
  pdf.registerFontkit(fontkit);
  const cert = data.kind === "certificate";
  const title = cert ? "Certificate" : "Statement of Attainment";
  pdf.setTitle(`${title} ${data.certificateNo} ${data.studentName}`);
  pdf.setAuthor(data.institution.name);
  pdf.setSubject(`${data.courseCode} ${data.courseName}`);
  const S = await pdf.embedFont(assets.sans, { subset: true });
  const SB = await pdf.embedFont(assets.sansBold, { subset: true });
  const R = await pdf.embedFont(assets.serif, { subset: true });
  const RB = await pdf.embedFont(assets.serifBold, { subset: true });
  const RI = await pdf.embedFont(assets.serifItalic, { subset: true });
  const embed = async (img?: CertImage | null): Promise<PDFImage | null> => {
    if (!img) return null;
    try { return img.type === "png" ? await pdf.embedPng(img.bytes) : await pdf.embedJpg(img.bytes); } catch { return null; }
  };
  const logo = design.showLogo ? await embed(assets.logo) : null;
  const signature = await embed(assets.signature);
  const nrt = await embed(assets.nrtLogo);
  const L = design.layout;
  const DARK = hexColour(design.dark, rgb(0.067, 0.122, 0.231));
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the Formal design is gold unless a colour is chosen; display only.
  const ACC = hexColour(design.accent, L === "formal" ? rgb(0.72, 0.54, 0.18) : rgb(0.918, 0.4, 0.098));
  const inst = data.institution;
  const serifLayout = L === "classic" || L === "formal";
  const HF = serifLayout ? RB : SB; // headings
  const BF = serifLayout ? R : S; // body
  const IF = serifLayout ? RI : S; // the "This is to certify" line

  const text = (p: PDFPage, s: string, x: number, top: number, size: number, font: PDFFont, color: RGB = INK, opacity = 1) =>
    p.drawText(s, { x, y: A4.h - top - size * 0.8, size, font, color, opacity });
  const centre = (p: PDFPage, s: string, cx: number, top: number, size: number, font: PDFFont, color: RGB = INK, spacing = 0) => {
    if (!spacing) { text(p, s, cx - font.widthOfTextAtSize(s, size) / 2, top, size, font, color); return; }
    const w = font.widthOfTextAtSize(s, size) + spacing * (s.length - 1);
    let x = cx - w / 2;
    for (const ch of s) { text(p, ch, x, top, size, font, color); x += font.widthOfTextAtSize(ch, size) + spacing; }
  };
  const fit = (s: string, font: PDFFont, max: number, width: number, min = 12) => { let z = max; while (font.widthOfTextAtSize(s, z) > width && z > min) z -= 1; return z; };
  const specimen = (p: PDFPage) => {
    if (!data.specimen) return;
    const w = (data.watermark || "SPECIMEN").toUpperCase();
    p.drawText(w, { x: 120, y: 260, size: w.length > 8 ? 80 : 96, font: SB, color: rgb(0.85, 0.1, 0.1), opacity: 0.12, rotate: degrees(40) });
  };
  const qrAt = (p: PDFPage, x: number, top: number, size: number, color: RGB) => {
    if (!design.showQr || !data.verifyUrl) return false;
    const qr = qrcode(0, "M"); qr.addData(data.verifyUrl); qr.make();
    const n = qr.getModuleCount(), cell = size / n;
    p.drawRectangle({ x: x - 4, y: A4.h - top - size - 4, width: size + 8, height: size + 8, color: WHITE });
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++)
      if (qr.isDark(r, c)) p.drawRectangle({ x: x + c * cell, y: A4.h - top - (r + 1) * cell, width: cell + 0.05, height: cell + 0.05, color });
    return true;
  };
  const contactLines = () => [
    [inst.address ? `Head Office: ${inst.address}` : "", inst.email ? `Email: ${inst.email}` : "", inst.phone ? `Phone: ${inst.phone}` : ""].filter(Boolean).join("   "),
    [inst.website ? `Web: ${inst.website.replace(/\/$/, "")}` : "", inst.rto ? `RTO ${inst.rto}` : "", inst.cricos ? `CRICOS ${inst.cricos}` : "", inst.abn ? `ABN ${inst.abn}` : ""].filter(Boolean).join("   "),
  ].filter(Boolean);

  // ---------------------------------------------------------------- page 1: the testamur
  const p1 = pdf.addPage([A4.w, A4.h]);
  const cx = L === "modern" ? 120 + (A4.w - 120) / 2 : A4.w / 2;
  const contentW = L === "modern" ? A4.w - 120 - 70 : A4.w - 140;

  if (L === "classic") {
    p1.drawRectangle({ x: 22, y: 22, width: A4.w - 44, height: A4.h - 44, borderColor: DARK, borderWidth: 3 });
    p1.drawRectangle({ x: 30, y: 30, width: A4.w - 60, height: A4.h - 60, borderColor: ACC, borderWidth: 0.8 });
  } else if (L === "modern") {
    p1.drawRectangle({ x: 0, y: 0, width: 120, height: A4.h, color: DARK });
    p1.drawRectangle({ x: 120, y: 0, width: 6, height: A4.h, color: ACC });
    for (let i = 0; i < 6; i++) p1.drawCircle({ x: 60, y: A4.h - 120 - i * 26, size: 3 + (i % 2), color: ACC, opacity: 0.5 + i * 0.08 });
    const vt = (inst.name || "").toUpperCase();
    p1.drawText(vt, { x: 72, y: 120, size: 13, font: SB, color: WHITE, opacity: 0.85, rotate: degrees(90) });
  } else if (L === "formal") {
    p1.drawRectangle({ x: 26, y: 26, width: A4.w - 52, height: A4.h - 52, borderColor: ACC, borderWidth: 1.6 });
    p1.drawRectangle({ x: 34, y: 34, width: A4.w - 68, height: A4.h - 68, borderColor: ACC, borderWidth: 0.5 });
    for (const [x, y, sx, sy] of [[34, A4.h - 34, 1, -1], [A4.w - 34, A4.h - 34, -1, -1], [A4.w - 34, 34, -1, 1], [34, 34, 1, 1]] as const) {
      p1.drawLine({ start: { x: x + sx * 8, y: y + sy * 8 }, end: { x: x + sx * 64, y: y + sy * 8 }, thickness: 2, color: ACC });
      p1.drawLine({ start: { x: x + sx * 8, y: y + sy * 8 }, end: { x: x + sx * 8, y: y + sy * 64 }, thickness: 2, color: ACC });
      p1.drawSvgPath("M 0 -5 L 5 0 L 0 5 L -5 0 Z", { x: x + sx * 20, y: y + sy * 20, color: ACC });
    }
  } else {
    p1.drawRectangle({ x: 0, y: A4.h - 10, width: A4.w, height: 10, color: ACC });
  }
  specimen(p1);

  let top = L === "classic" || L === "formal" ? 96 : 84;
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  const left = L === "minimal" ? 70 : null;
  const place = (s: string, size: number, font: PDFFont, color: RGB = INK, spacing = 0) => {
    if (left !== null) text(p1, s, left, top, size, font, color); else centre(p1, s, cx, top, size, font, color, spacing);
  };
  if (logo) {
    const h = 58, w = Math.min(220, (logo.width / logo.height) * h);
    const x = left !== null ? left : cx - w / 2;
    p1.drawImage(logo, { x, y: A4.h - top - h, width: w, height: h });
    top += h + 44;
  } else { place(inst.name.toUpperCase(), 14, SB, DARK); top += 56; }

  const heading = cert ? "CERTIFICATE" : "STATEMENT OF ATTAINMENT";
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  const hs = cert ? (L === "minimal" ? 40 : 44) : (L === "minimal" ? 28 : 30);
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  place(heading, fit(heading, HF, hs, contentW, 20), HF, DARK, cert && L !== "minimal" ? 5 : 1.5);
  top += hs + 6;
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  if (L !== "minimal") { p1.drawRectangle({ x: cx - 40, y: A4.h - top - 6, width: 80, height: 2, color: ACC }); }
  else p1.drawRectangle({ x: left!, y: A4.h - top - 6, width: 60, height: 2, color: ACC });
  top += 48;
  place("This is to certify that", 14, IF, MUTED);
  top += 46;
  const nameLines = wrap(data.studentName.toUpperCase(), HF, 30, contentW);
  const ns = nameLines.length > 1 ? 26 : fit(data.studentName.toUpperCase(), HF, 32, contentW, 18);
  for (const l of wrap(data.studentName.toUpperCase(), HF, ns, contentW)) { place(l, ns, HF, L === "formal" ? DARK : ACC); top += ns * 1.15; }
  top += 18;
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  place(cert ? "has successfully completed the requirements for the qualification" : "has attained the units of competency listed in the record of results,", 12, BF, INK);
  top += 18;
  if (!cert) { place("which form part of the qualification", 12, BF, INK); top += 18; }
  top += 14;
  const qual = `${data.courseCode} ${data.courseName}`;
  const qs = fit(qual, HF, 20, contentW, 13);
  for (const l of wrap(qual, HF, qs, contentW)) { place(l, qs, HF, DARK); top += qs * 1.25; }
  top += 18;
  // rule-policy: regulatory aqf-issuance 2026-12-22 owner (CERT-TEMPLATES): AQF Qualifications Issuance Policy, https://www.aqf.edu.au/framework/aqf-qualifications-issuance-policy; no configurable value.
  const aqf = cert ? "The qualification is recognised within the Australian Qualifications Framework"
    : "These units of competency are nationally recognised and form part of a qualification within the Australian Qualifications Framework";
  for (const l of wrap(aqf.toUpperCase(), BF, 8.5, contentW - 40)) { place(l, 8.5, BF, MUTED, 0.6); top += 12; }

  if (L === "formal") {
    // the seal: rings with the RTO code
    const sx = A4.w / 2 + 20, sy = (design.showContact ? 250 : 210) - 20;
    p1.drawCircle({ x: sx, y: sy, size: 44, color: ACC, opacity: 0.12 });
    p1.drawCircle({ x: sx, y: sy, size: 40, borderColor: ACC, borderWidth: 1.5, opacity: 0 });
    p1.drawCircle({ x: sx, y: sy, size: 33, borderColor: ACC, borderWidth: 0.6, opacity: 0 });
    const t1 = inst.rto ? `RTO ${inst.rto}` : "RTO";
    p1.drawText(t1, { x: sx - SB.widthOfTextAtSize(t1, 9) / 2, y: sy - 3, size: 9, font: SB, color: ACC });
    const t2 = "OFFICIAL"; p1.drawText(t2, { x: sx - S.widthOfTextAtSize(t2, 6) / 2, y: sy + 9, size: 6, font: S, color: ACC });
  }

  // Signature block, issue date, number, QR.
  const sigTop = A4.h - (design.showContact ? 250 : 210);
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
  const sigX = L === "modern" ? 160 : L === "minimal" ? 70 : 80;
  if (signature) {
    const h = 44, w = Math.min(170, (signature.width / signature.height) * h);
    p1.drawImage(signature, { x: sigX, y: A4.h - sigTop + 4, width: w, height: h });
  }
  p1.drawLine({ start: { x: sigX, y: A4.h - sigTop }, end: { x: sigX + 180, y: A4.h - sigTop }, thickness: 0.7, color: INK });
  text(p1, (design.signerName || "Authorised signatory").toUpperCase(), sigX, sigTop + 6, 10.5, SB, INK);
  if (design.signerTitle) text(p1, design.signerTitle, sigX, sigTop + 20, 9, S, MUTED);
  text(p1, `Issued: ${issueDate(data.issuedAt)}`, sigX, sigTop + 44, 9, S, INK);
  text(p1, `${cert ? "Certificate" : "Statement"} number: ${data.certificateNo}`, sigX, sigTop + 57, 9, S, INK);
  if (data.studentId) text(p1, `Student ID: ${data.studentId}`, sigX, sigTop + 70, 9, S, INK);
  if (data.verifyCode) text(p1, `Verification code: ${data.verifyCode}`, sigX, sigTop + (data.studentId ? 84 : 70), 9, S, INK);
  const qrSize = 74;
  const qx = A4.w - (L === "classic" || L === "formal" ? 64 : 54) - qrSize;
  if (qrAt(p1, qx, sigTop - 40, qrSize, DARK)) {
    const v = "Scan to verify";
    text(p1, v, qx + (qrSize - S.widthOfTextAtSize(v, 7.5)) / 2, sigTop + qrSize - 34, 7.5, S, MUTED);
  }
  if (nrt) {
    const h = 40, w = (nrt.width / nrt.height) * h;
    p1.drawImage(nrt, { x: qx - w - 18, y: A4.h - sigTop - qrSize + 40 + (qrSize - h) / 2, width: w, height: h });
  }
  if (design.showContact) {
    const lines = contactLines();
    const ft = A4.h - (L === "classic" || L === "formal" ? 74 : 60);
    // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): part of the rule recorded in fixedRules.ts; no configurable value.
    if (L === "modern" || L === "minimal") p1.drawLine({ start: { x: L === "modern" ? 150 : 70, y: A4.h - ft + 10 }, end: { x: A4.w - 50, y: A4.h - ft + 10 }, thickness: 0.5, color: LINE });
    lines.forEach((l, i) => {
      const z = fit(l, S, 7.5, contentW, 6);
      if (left !== null || L === "modern") text(p1, l, L === "modern" ? 150 : 70, ft + i * 11, z, S, MUTED);
      else centre(p1, l, cx, ft + i * 11, z, S, MUTED);
    });
  }

  // ---------------------------------------------------------------- record of results
  const pages: PDFPage[] = [];
  const M = 48;
  const tw = A4.w - 2 * M;
  const col = { code: M + 8, name: M + 92, outcome: M + tw - 96, date: M + tw - 50 };
  const header = (p: PDFPage, first: boolean) => {
    if (L === "modern") { p.drawRectangle({ x: 0, y: A4.h - 8, width: A4.w, height: 8, color: DARK }); p.drawRectangle({ x: 0, y: A4.h - 11, width: A4.w, height: 3, color: ACC }); }
    else p.drawRectangle({ x: 0, y: A4.h - 6, width: A4.w, height: 6, color: L === "formal" ? ACC : DARK });
    let t = 34;
    if (logo) { const h = 30, w = Math.min(120, (logo.width / logo.height) * h); p.drawImage(logo, { x: A4.w - M - w, y: A4.h - t - h, width: w, height: h }); }
    text(p, "Record of Results", M, t, 20, HF, DARK); t += 30;
    if (first) {
      for (const [k, v] of [["Name", data.studentName.toUpperCase()], ["Student ID", data.studentId ?? ""], ["Qualification", `${data.courseCode} ${data.courseName}`],
        [cert ? "Certificate number" : "Statement number", data.certificateNo]] as const) {
        if (!v) continue;
        text(p, `${k}:`, M, t, 9.5, SB, INK); text(p, v, M + 112, t, 9.5, S, INK); t += 15;
      }
      t += 8;
    } else { text(p, `${data.studentName.toUpperCase()} · ${data.courseCode} (continued)`, M, t, 9, S, MUTED); t += 20; }
    p.drawRectangle({ x: M, y: A4.h - t - 26, width: tw, height: 26, color: DARK });
    text(p, "UNIT CODE", col.code, t + 9, 7.5, SB, WHITE); text(p, "UNIT OF COMPETENCY", col.name, t + 9, 7.5, SB, WHITE);
    text(p, "OUTCOME", col.outcome, t + 9, 7.5, SB, WHITE); text(p, "DATE", col.date, t + 9, 7.5, SB, WHITE);
    return t + 26;
  };
  const footTop = A4.h - 92;
  let page = pdf.addPage([A4.w, A4.h]); pages.push(page); specimen(page);
  top = header(page, true);
  data.units.forEach((u, i) => {
    const lines = wrap(u.name, S, 9, col.outcome - col.name - 12);
    const h = Math.max(20, lines.length * 11.5 + 8.5);
    if (top + h > footTop) { page = pdf.addPage([A4.w, A4.h]); pages.push(page); specimen(page); top = header(page, false); }
    if (i % 2 === 0) page.drawRectangle({ x: M, y: A4.h - top - h, width: tw, height: h, color: PAPER });
    text(page, u.code, col.code, top + (h - 9) / 2, 9, SB, INK);
    lines.forEach((l, k) => text(page, l, col.name, top + (h - lines.length * 11.5) / 2 + k * 11.5 + 1.5, 9, S, INK));
    text(page, outcomeLabel(u.outcome), col.outcome + 6, top + (h - 9) / 2, 9, SB, outcomeLabel(u.outcome) === "C" ? INK : ACC);
    text(page, monthYear(u.date), col.date, top + (h - 9) / 2, 9, S, INK);
    page.drawLine({ start: { x: M, y: A4.h - top - h }, end: { x: M + tw, y: A4.h - top - h }, thickness: 0.4, color: LINE });
    top += h;
  });
  if (top + 50 > footTop) { page = pdf.addPage([A4.w, A4.h]); pages.push(page); specimen(page); top = header(page, false); }
  top += 12;
  text(page, `Total units of competency: ${data.units.length}`, M, top, 10, SB, INK); top += 20;
  // rule-policy: technical cert-templates 2026-12-22 owner (CERT-TEMPLATES): the outcome legend printed under the results; no configurable value.
  text(page, "C - Competent   ·   CT - Credit Transfer   ·   RPL-G - Recognition of Prior Learning Granted", M, top, 8, S, MUTED);
  pages.forEach((p, i) => {
    const t = A4.h - 46;
    p.drawLine({ start: { x: M, y: 50 }, end: { x: A4.w - M, y: 50 }, thickness: 0.5, color: LINE });
    const left = `${inst.name}${inst.rto ? ` · RTO ${inst.rto}` : ""}${inst.cricos ? ` · CRICOS ${inst.cricos}` : ""}`;
    text(p, left, M, t - 4, 7.5, S, MUTED);
    text(p, `${data.certificateNo}${data.verifyCode ? ` · Verification code ${data.verifyCode}` : ""} · Page ${i + 1} of ${pages.length}`, M, t + 8, 7.5, S, MUTED);
    if (i === pages.length - 1 && data.verifyUrl && design.showQr) {
      const v = `Verify: ${data.verifyUrl}`;
      text(p, v, A4.w - M - S.widthOfTextAtSize(v, 7.5), t + 8, 7.5, S, MUTED);
    }
  });
  // CERT-TAMPER-LOCK / CERT-TEST-DATA (owner 2026-12-23): every page says where to check it, and a test document says TEST on every page.
  for (const p of pdf.getPages()) {
    if (data.verifyUrl) {
      // rule-policy: technical cert-tamper-lock 2026-12-23 owner (CERT-TAMPER-LOCK): "Check this document at" the verify address on every page; no configurable value.
      const v = `Check this document at ${data.verifyUrl}`;
      text(p, v, (A4.w - S.widthOfTextAtSize(v, 7)) / 2, A4.h - 16, 7, S, MUTED);
    }
    // rule-policy: technical cert-test-data 2026-12-23 owner (CERT-TEST-DATA): a test document is watermarked TEST on every page; no configurable value.
    if (data.test) p.drawText("TEST", { x: 150, y: 300, size: 150, font: SB, color: rgb(0.85, 0.1, 0.1), opacity: 0.18, rotate: degrees(40) });
  }
  return pdf.save();
}
