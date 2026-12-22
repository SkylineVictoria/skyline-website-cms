/**
 * CERT-SHARE (owner 2026-12-22): a student shares the real official PDF of their certificates by a private link (PIN, expiry date, email,
 * Stop sharing); CERT-CHECK-FILE: anyone checks a PDF against SLIT's stored official copies. The rules are enforced in the database
 * (certificate_share_*, certificate_check_file); a shared file is read only through the Edge Function certificate-share.
 */
import { supabase } from "@/pages/admin/lib/supabase";
import type { Completion } from "@/pages/CertificatePage";

export interface ShareDocument { id: string; kind: "certificate" | "statement"; certificateNo: string; courseCode: string; courseName: string; revoked: boolean }
export interface CertificateShare {
  id: string; createdAt: string; expiresAt: string; stoppedAt: string | null; stopNote: string | null; state: "active" | "expired" | "stopped"; hasPin: boolean;
  recipientName: string | null; recipientEmail: string | null; emailState: string | null; emailReason: string | null; openCount: number; lastOpenedAt: string | null;
  link: string | null; documents: ShareDocument[]; studentId?: string; studentName?: string | null;
}
export type MyCertificate = Completion & { hasOfficialCopy: boolean };
export interface MyCertificates { maxDays: number; certificates: MyCertificate[]; shares: CertificateShare[] }
export interface SharedDocument { kind: "certificate" | "statement"; certificateNo: string; holder: string; courseCode: string; courseName: string; issuedAt: string; verifyCode: string; revoked: boolean; available: boolean }
export interface VerifyResult {
  status: "valid" | "revoked"; kind: "certificate" | "statement"; certificateNo: string; verifyCode: string; holder: string;
  courseCode: string; courseName: string; issuedAt: string; unitCount: number; revokedAt: string | null; issuer: string; rto: string | null; latestCopy?: boolean;
}

export const kindName = (kind: "certificate" | "statement") => (kind === "certificate" ? "Certificate" : "Statement of Attainment");
export const shareDay = (iso: string) => new Date(iso).toLocaleDateString("en-AU", { day: "numeric", month: "long", year: "numeric", timeZone: "Australia/Melbourne" });

async function rpc<T>(name: string, args?: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.rpc(name, args);
  if (error) throw new Error(error.message);
  return data as T;
}
export const myCertificates = () => rpc<MyCertificates>("certificate_share_mine");
export const createShare = (x: { ids: string[]; days: number; pin: string | null; email: string; name: string }) =>
  rpc<CertificateShare>("certificate_share_create", { p_completions: x.ids, p_days: x.days, p_pin: x.pin, p_email: x.email.trim() || null, p_name: x.name.trim() || null });
export const stopShare = (id: string) => rpc<CertificateShare>("certificate_share_stop", { p_id: id });
export const staffShares = () => rpc<{ canStop: boolean; shares: CertificateShare[] }>("certificate_share_staff_list");

/** How long a link may work: the usual choices up to SLIT's longest time, which is always offered. */
export function dayChoices(maxDays: number): number[] {
  return [...new Set([7, 30, 90, 180, 365].filter((d) => d < maxDays).concat(maxDays))].sort((a, b) => a - b);
}
/** Six random numbers, each equally likely. */
export function randomPin(): string {
  let pin = "";
  while (pin.length < 6) for (const b of crypto.getRandomValues(new Uint8Array(12))) if (b < 250 && pin.length < 6) pin += String(b % 10);
  return pin;
}
/** What happened to the share's email, in plain words ("" when none was asked for). */
export function emailNote(s: Pick<CertificateShare, "recipientEmail" | "emailState" | "emailReason">): string {
  if (!s.recipientEmail) return "";
  if (s.emailState === "suppressed" && s.emailReason === "testing_mode") return `Not emailed to ${s.recipientEmail}: Skyline is in testing mode. Copy the link and send it yourself.`;
  if (s.emailState === "sent" || s.emailState === "delivered") return `Emailed to ${s.recipientEmail}`;
  if (s.emailState === "pending" || s.emailState === "sending") return `Being emailed to ${s.recipientEmail}`;
  return `The email to ${s.recipientEmail} was not delivered. Copy the link and send it yourself.`;
}

export async function sha256Of(file: Blob): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())), (b) => b.toString(16).padStart(2, "0")).join("");
}
/** The certificate this exact file is an official copy of, else null. Only the file's fingerprint is sent, never the file. */
export const checkFile = async (file: Blob) => rpc<VerifyResult | null>("certificate_check_file", { p_sha256: await sha256Of(file) });

export type ShareStatus = "ok" | "pin" | "bad_pin" | "locked" | "gone" | "busy";
export async function openShare(token: string, pin: string): Promise<{ status: ShareStatus; expiresAt?: string; documents?: SharedDocument[] }> {
  const { data, error } = await supabase.functions.invoke("certificate-share", { body: { action: "open", token, pin: pin || undefined } });
  if (error || !data?.status) throw new Error("This could not be opened now. Please try again.");
  return data;
}
export async function sharedFile(token: string, pin: string, index: number): Promise<Blob> {
  const { data, error } = await supabase.functions.invoke("certificate-share", { body: { action: "file", token, pin: pin || undefined, index } });
  if (error) throw new Error("The document could not be opened now. Please try again.");
  if (!(data instanceof Blob)) throw new Error("This document is no longer shared.");
  return new Blob([data], { type: "application/pdf" });
}
