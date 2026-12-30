/** CERT-SHARE: the parts of certificate sharing that need no server (tested offline in scripts/test-staff-registration.ts). */

/** How long a link may work: the usual choices up to SLIT's longest time, which is always offered. */
import { brandText } from "./brandText";
export function dayChoices(maxDays: number): number[] {
// rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): the usual choices up to the setting lms.certificate_share_max_days.
  return [...new Set([7, 30, 90, 180, 365].filter((d) => d < maxDays).concat(maxDays))].sort((a, b) => a - b);
}
/** Six random numbers, each equally likely. */
export function randomPin(): string {
  let pin = "";
  while (pin.length < 6) for (const b of crypto.getRandomValues(new Uint8Array(12))) if (b < 250 && pin.length < 6) pin += String(b % 10);
  return pin;
}
/** What happened to the share's email, in plain words ("" when none was asked for). */
export function emailNote(s: { recipientEmail: string | null; emailState: string | null; emailReason: string | null }): string {
  if (!s.recipientEmail) return "";
  if (s.emailState === "suppressed" && s.emailReason === "testing_mode") return brandText(`Not emailed to ${s.recipientEmail}: Skyline is in testing mode. Copy the link and send it yourself.`);
  if (s.emailState === "sent" || s.emailState === "delivered") return `Emailed to ${s.recipientEmail}`;
  if (s.emailState === "pending" || s.emailState === "sending") return `Being emailed to ${s.recipientEmail}`;
  return `The email to ${s.recipientEmail} was not delivered. Copy the link and send it yourself.`;
}

export async function sha256Of(file: Blob): Promise<string> {
  return Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", await file.arrayBuffer())), (b) => b.toString(16).padStart(2, "0")).join("");
}

/** CERT-BADGE: LinkedIn's "Add licence or certification" form, filled in; the student checks and saves it there. */
export function linkedInUrl(c: { kind: string; courseCode: string; courseName: string; certificateNo: string; issuedAt: string }, verifyUrl: string): string {
  const [year, month] = new Date(c.issuedAt).toLocaleDateString("en-CA", { timeZone: "Australia/Melbourne" }).split("-");
  return `https://www.linkedin.com/profile/add?${new URLSearchParams({ startTask: "CERTIFICATION_NAME", name: `${c.kind === "certificate" ? "" : "Statement of Attainment: "}${c.courseCode} ${c.courseName}`,
    organizationName: brandText("Skyline Institute of Technology"), issueYear: year, issueMonth: String(Number(month)), certUrl: verifyUrl, certId: c.certificateNo })}`;
}

/** STATEMENT-UNITS: what tells one statement from another: its unit when there is one, else how many it lists. */
export const unitsOnIt = (c: { units: { code: string }[] }) => (c.units.length === 1 ? c.units[0].code : `${c.units.length} units`);
/** STATEMENT-UNITS: by unit code, the numbers of the student's current statements that already list it. */
export function listedOn(completions: { kind: string; certificateNo: string; revokedAt?: string | null; units: { code: string }[] }[]): Record<string, string[]> {
  const out: Record<string, string[]> = {};
  // rule-policy: technical statement-units 2026-12-22 owner (STATEMENT-UNITS): current statements only; no configurable value.
  for (const c of completions) if (c.kind === "statement" && !c.revokedAt) for (const u of c.units) (out[u.code] ??= []).push(c.certificateNo);
  return out;
}

/** CERT-CARD: the words sent with the card; never a link. */
export const cardMessage = (c: { kind: string; courseCode: string; courseName: string; studentName?: string }, byStaff = false) =>
  // rule-policy: technical cert-card 2026-12-23 owner (CERT-CARD): the words of a shared card; no configurable value.
  brandText(`${byStaff ? `${c.studentName},` : "My"} ${c.kind === "certificate" ? "certificate" : "Statement of Attainment"}: ${c.courseCode} ${c.courseName}, Skyline Institute of Technology. Scan the code on the card to check it.`);
/** CERT-CARD: text in at most `max` lines that fit; what is left over ends in "…". */
export function cardLines(text: string, max: number, fits: (t: string) => boolean): string[] {
  const out: string[] = [], words = text.trim().split(/\s+/);
  while (words.length && out.length < max) {
    let line = words.shift()!;
    while (words.length && fits(`${line} ${words[0]}`)) line += ` ${words.shift()}`;
    out.push(line);
  }
  if (words.length) { let last = out[out.length - 1]; while (last.includes(" ") && !fits(`${last}…`)) last = last.slice(0, last.lastIndexOf(" ")); out[out.length - 1] = `${last}…`; }
  return out;
}
