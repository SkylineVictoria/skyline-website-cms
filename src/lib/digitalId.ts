// DIGITAL-ID (owner 2026-12-23): the photo ID on the phone for students, staff and trainers. Validity, the 30-second screen QR and printed
// codes are all worked out on the server (supabase/migrations/20261223130000_digital_id.sql); the signing secrets never reach the browser.
// This module: calls, the QR picture, and the printed card (PDF 85.6 x 54 mm).
import { brandText } from "./brandText";
import { PDFDocument, StandardFonts, clip, endPath, popGraphicsState, pushGraphicsState, rectangle, rgb, type PDFFont, type PDFImage, type PDFPage } from "pdf-lib";
import qrcode from "qrcode-generator";
import { useEffect, useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";

export type IdKind = "student" | "staff";
export type PhotoSource = { type: "data"; data: string } | { type: "storage"; bucket: string; path: string } | null;
export type IdState = {
  id: string | null; kind: IdKind; holder: string; name: string; line: string | null; label: "Current student" | "Staff" | "Trainer";
  number: string | null; validTo: string | null; photo: boolean; missing: { key: string; text: string }[]; valid: boolean;
  stopped: string | null; off: boolean; offReason: string | null; offAt: string | null;
  available?: boolean; photoSource?: PhotoSource; printed?: boolean;
  history?: { action: string; reason: string | null; at: string; by: string }[];
};
// rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
export type CheckResult = { status: "valid"; name: string; label: string; photo: string | null; checkedAt: string }
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  | { status: "invalid" | "busy"; checkedAt: string };

const fail = (error: { message?: string } | null, fallback: string) => new Error(error?.message || fallback);

// rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
export async function idMine(kind: IdKind): Promise<IdState | { available: false }> {
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  const { data, error } = await supabase.rpc("digital_id_mine", { p_kind: kind });
  if (error) throw fail(error, "Your ID could not be loaded.");
  return data as IdState;
}
export async function idQr(kind: IdKind): Promise<{ code: string; refreshIn: number }> {
  const { data, error } = await supabase.rpc("digital_id_qr", { p_kind: kind });
  if (error) throw fail(error, "The QR code could not be made.");
  return data as { code: string; refreshIn: number };
}
export async function idPrint(id: string): Promise<IdState & { printCode: string }> {
  const { data, error } = await supabase.rpc("digital_id_print", { p_id: id });
  if (error) throw fail(error, "The ID could not be printed.");
  return data as IdState & { printCode: string };
}
export async function idReportLost(id: string): Promise<{ hadPrinted: boolean }> {
  const { data, error } = await supabase.rpc("digital_id_report_lost", { p_id: id });
  if (error) throw fail(error, "The printed ID could not be reported lost.");
  return data as { hadPrinted: boolean };
}
export async function idTurn(id: string, on: boolean, reason: string): Promise<IdState> {
  const { data, error } = await supabase.rpc("digital_id_turn", { p_id: id, p_on: on, p_reason: reason || null });
  if (error) throw fail(error, "The ID could not be changed.");
  return data as IdState;
}
export async function idAdminList(search: string, filter: string): Promise<{ rows: IdState[]; more: boolean }> {
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  const { data, error } = await supabase.rpc("digital_id_admin_list", { p_search: search || null, p_filter: filter });
  if (error) throw fail(error, "The ID list could not be loaded.");
  return data as { rows: IdState[]; more: boolean };
}
export async function idAdminOpen(kind: IdKind, holder: string): Promise<IdState> {
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  const { data, error } = await supabase.rpc("digital_id_admin_open", { p_kind: kind, p_holder: holder });
  if (error) throw fail(error, "The ID could not be opened.");
  return data as IdState;
}
/** A staff photo (the person's own, or by an admin): uploaded to the private bucket, then recorded. */
export async function idStaffPhotoSave(profile: string, file: File): Promise<IdState> {
  const type = file.type === "image/png" ? "image/png" : "image/jpeg";
  const path = `staff/${profile}/${crypto.randomUUID()}.${type === "image/png" ? "png" : "jpg"}`;
  const up = await supabase.storage.from("id-photos").upload(path, file, { contentType: type, upsert: false });
  if (up.error) throw fail(up.error, "The photo could not be uploaded.");
  const { data, error } = await supabase.rpc("digital_id_staff_photo_set", { p_profile: profile, p_path: path });
  if (error) throw fail(error, "The photo could not be saved.");
  return data as IdState;
}
/** DIGITAL-ID-FIX (owner 2026-12-23): an admin adds a student's ID photo from the ID cards drawer (kept like the induction photo). */
export async function idStudentPhotoSave(student: string, file: File, source: "camera" | "upload"): Promise<IdState> {
  const bytes = new Uint8Array(await file.arrayBuffer());
  let bin = ""; for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  const { data, error } = await supabase.rpc("digital_id_student_photo_save", { p_student: student, p_photo: { name: file.name.slice(0, 200), content: btoa(bin) }, p_source: source });
  if (error) throw fail(error, "The photo could not be saved.");
  return data as IdState;
}
/** A photo to show: the student's induction image as it is, a staff photo through a 5-minute signed link (own or admin access). */
export async function idPhotoUrl(source: PhotoSource | undefined): Promise<string | null> {
  if (!source) return null;
  if (source.type === "data") return source.data;
  const { data } = await supabase.storage.from(source.bucket).createSignedUrl(source.path, 300);
  return data?.signedUrl ?? null;
}
export async function idCheck(code: string): Promise<CheckResult> {
  const { data, error } = await supabase.functions.invoke("digital-id-check", { body: { code } });
  // The function's own wording is never shown: any failure reads the same.
  // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
  if (error || !data?.status) throw new Error("This ID could not be checked now. Please try again.");
  return data as CheckResult;
}

/** The address a QR opens: the public check page. */
export const checkAddress = (code: string, origin = window.location.origin) => `${origin}/check-id/${encodeURIComponent(code)}`;

export function qrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ cellSize: 6, margin: 2, scalable: true });
}

export const idDate = (d: string | null) => d ? new Date(`${d}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "";
// rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
export const melbourneClock = (d = new Date()) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", hour: "numeric", minute: "2-digit", second: "2-digit" }).format(d);
// rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
export const melbourneStamp = (iso: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "Australia/Melbourne", day: "numeric", month: "short", year: "numeric", hour: "numeric", minute: "2-digit" }).format(new Date(iso));

export type Institution = { name: string; logo: string; phone: string; address: string; rto: string; cricos: string };
/** SLIT's name, logo and phone from Website Settings (never hardcoded). */
export function useInstitution(): Institution | null {
  const [inst, setInst] = useState<Institution | null>(null);
  useEffect(() => {
    let live = true;
    // rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): photo ID screens, codes and display; no configurable value.
    void supabase.from("cms_settings").select("name,logo,phone,address,rto,cricos").limit(1).maybeSingle().then(({ data }) => {
      if (live && data) setInst({ name: data.name ?? "", logo: data.logo ?? "", phone: data.phone ?? "", address: data.address ?? "", rto: data.rto ?? "", cricos: data.cricos ?? "" });
    });
    return () => { live = false; };
  }, []);
  return inst;
}

// ------------------------------------------------------------------------------------------------ printed card
// rule-policy: technical digital-id 2026-12-23 owner (DIGITAL-ID): a printed ID is 85.6 x 54 mm and carries its own code; no configurable value.
export const MM = 72 / 25.4;
export const CARD_W = 85.6 * MM, CARD_H = 54 * MM;
export type PrintCard = { state: IdState; code: string; photo: Uint8Array | null; photoType: "png" | "jpeg" | null };

export async function bytesOf(url: string): Promise<{ bytes: Uint8Array; type: "png" | "jpeg" | null } | null> {
  try {
    const res = await fetch(url);
    if (!res.ok) return null;
    const bytes = new Uint8Array(await res.arrayBuffer());
    const type = bytes[0] === 0x89 && bytes[1] === 0x50 ? "png" : bytes[0] === 0xff && bytes[1] === 0xd8 ? "jpeg" : null;
    return { bytes, type };
  } catch { return null; }
}
/** Gets a card ready to print: a new printed code (cancelling any earlier one) and the photo bytes. */
export async function preparePrint(id: string): Promise<PrintCard> {
  const s = await idPrint(id);
  const url = await idPhotoUrl(s.photoSource);
  const photo = url ? await bytesOf(url) : null;
  return { state: s, code: s.printCode, photo: photo?.bytes ?? null, photoType: photo?.type ?? null };
}

export function drawQr(page: PDFPage, text: string, x: number, y: number, size: number) {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  const n = qr.getModuleCount(), quiet = 2, cell = size / (n + quiet * 2);
  page.drawRectangle({ x, y, width: size, height: size, color: rgb(1, 1, 1) });
  for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) {
    if (qr.isDark(r, c)) page.drawRectangle({ x: x + (c + quiet) * cell, y: y + size - (r + quiet + 1) * cell, width: cell + 0.05, height: cell + 0.05, color: rgb(0, 0, 0) });
  }
}
export function fit(font: PDFFont, text: string, size: number, max: number): string {
  let t = text;
  while (t.length > 1 && font.widthOfTextAtSize(t, size) > max) t = t.slice(0, -1);
  return t === text ? t : `${t.slice(0, -1)}…`;
}

/** Runs `fn` once and hands every caller the same result: one drawer opening makes one print, however often its loader is called
 * (a second print would cancel the code on the PDF already shown). */
export function once<T>(fn: () => Promise<T>): () => Promise<T> {
  let p: Promise<T> | null = null;
  return () => (p ??= fn().catch((e) => { p = null; throw e; }));
}

/** One page per card, 85.6 x 54 mm. */
export async function buildIdCardsPdf(cards: PrintCard[], inst: Institution | null, origin = window.location.origin): Promise<Blob> {
  const pdf = await PDFDocument.create();
  pdf.setTitle(cards.length === 1 ? `ID card ${cards[0].state.name}` : "ID cards");
  pdf.setProducer(brandText("Skyline"));
  const bold = await pdf.embedFont(StandardFonts.HelveticaBold), regular = await pdf.embedFont(StandardFonts.Helvetica);
  let logo: PDFImage | null = null;
  if (inst?.logo) {
    const l = await bytesOf(inst.logo);
    try { logo = l?.type === "png" ? await pdf.embedPng(l.bytes) : l?.type === "jpeg" ? await pdf.embedJpg(l.bytes) : null; } catch { logo = null; }
  }
  for (const card of cards) {
    const s = card.state, staff = s.kind === "staff";
    const page = pdf.addPage([CARD_W, CARD_H]);
    const bar = 7 * MM;
    page.drawRectangle({ x: 0, y: CARD_H - bar, width: CARD_W, height: bar, color: staff ? rgb(0.96, 0.51, 0.13) : rgb(0.23, 0.24, 0.25) });
    const ink = staff ? rgb(0.14, 0.16, 0.18) : rgb(1, 1, 1);
    page.drawText(staff ? (s.label === "Trainer" ? "TRAINER" : "STAFF") : "STUDENT", { x: 3.5 * MM, y: CARD_H - bar + 2.2 * MM, size: 9, font: bold, color: ink });
    page.drawText(`Valid to ${idDate(s.validTo)}`, { x: CARD_W - 3.5 * MM - regular.widthOfTextAtSize(`Valid to ${idDate(s.validTo)}`, 6.5), y: CARD_H - bar + 2.4 * MM, size: 6.5, font: regular, color: ink });
    // photo
    const px = 3.5 * MM, pw = 20 * MM, ph = 26.5 * MM, py = CARD_H - bar - 3 * MM - ph;
    let drawn = false;
    if (card.photo && card.photoType) {
      try {
        const img = card.photoType === "png" ? await pdf.embedPng(card.photo) : await pdf.embedJpg(card.photo);
        const scale = Math.max(pw / img.width, ph / img.height), w = img.width * scale, h = img.height * scale;
        // cropped to the photo box (cover)
        page.pushOperators(pushGraphicsState(), rectangle(px, py, pw, ph), clip(), endPath());
        page.drawImage(img, { x: px - (w - pw) / 2, y: py - (h - ph) / 2, width: w, height: h });
        page.pushOperators(popGraphicsState());
        drawn = true;
      } catch { drawn = false; }
    }
    if (!drawn) page.drawRectangle({ x: px, y: py, width: pw, height: ph, color: rgb(0.89, 0.9, 0.91) });
    // text column
    const tx = px + pw + 3 * MM, qs = 22 * MM, qx = CARD_W - 3 * MM - qs, tw = qx - tx - 2 * MM;
    let ty = CARD_H - bar - 6 * MM;
    if (logo) {
      const lh = 5.5 * MM, lw = Math.min(tw, logo.width * (lh / logo.height));
      page.drawImage(logo, { x: tx, y: ty - lh + 3 * MM, width: lw, height: lw * (logo.height / logo.width) });
      ty -= lh;
    } else if (inst?.name) {
      page.drawText(fit(bold, inst.name, 6.5, tw), { x: tx, y: ty, size: 6.5, font: bold, color: rgb(0.3, 0.3, 0.31) });
      ty -= 4 * MM;
    }
    page.drawText(fit(bold, s.name, 10, tw), { x: tx, y: ty - 2 * MM, size: 10, font: bold, color: rgb(0.14, 0.16, 0.18) });
    page.drawText(fit(regular, s.line ?? "", 7, tw), { x: tx, y: ty - 6 * MM, size: 7, font: regular, color: rgb(0.14, 0.16, 0.18) });
    page.drawText(fit(regular, `${staff ? "Staff no." : "Student ID"} ${s.number ?? ""}`, 6.5, tw), { x: tx, y: ty - 10.5 * MM, size: 6.5, font: regular, color: rgb(0.33, 0.35, 0.37) });
    // QR (its own fixed printed code)
    drawQr(page, checkAddress(card.code, origin), qx, py + (ph - qs) / 2 + 2 * MM, qs);
    page.drawText("Scan to check", { x: qx + (qs - regular.widthOfTextAtSize("Scan to check", 5.5)) / 2, y: py + (ph - qs) / 2 - 0.5 * MM, size: 5.5, font: regular, color: rgb(0.33, 0.35, 0.37) });
  }
  return new Blob([await pdf.save()], { type: "application/pdf" });
}
