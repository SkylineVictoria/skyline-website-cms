// PLAN-LAST-INSTALMENT (owner 2026-12-22): the pure parts of src/lib/courseEnd.ts (dates in the database's wording, reading an extended
// CoE / VoE's text), kept apart so the offline tests load them without the database client.
import type { CourseEndInfo } from "./courseEnd";

const MON = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
/** "20 Jun 2027" from an ISO date ("—" when empty), as the database writes it in its messages. */
export const longDay = (iso: string | null | undefined) => {
  const m = /^(\d{4})-(\d{2})-(\d{2})/.exec(String(iso ?? ""));
  return m ? `${Number(m[3])} ${MON[Number(m[2]) - 1]} ${m[1]}` : "—";
};
/** The database's message for a last instalment past the limit (payment_last_due_message). */
export const lastDueMessage = (lastDue: string, info: Pick<CourseEndInfo, "latestAllowed" | "courseEnd">) =>
  `The last instalment is ${longDay(lastDue)}. It must be on or before ${longDay(info.latestAllowed)} (course ends ${longDay(info.courseEnd)}). Change the dates or add an extended CoE / VoE.`;

const MONTHS: Record<string, string> = { jan: "01", feb: "02", mar: "03", apr: "04", may: "05", jun: "06", jul: "07", aug: "08", sep: "09", oct: "10", nov: "11", dec: "12" };
/** An ISO date from "20/06/2027", "20-06-2027", "2027-06-20" or "20 June 2027"; null when it is not a real date. */
export function isoFrom(text: string): string | null {
  let y = "", m = "", d = "";
  const dmy = /\b(\d{1,2})[/.-](\d{1,2})[/.-](\d{4})\b/.exec(text);
  const ymd = /\b(\d{4})-(\d{2})-(\d{2})\b/.exec(text);
  const named = /\b(\d{1,2})(?:st|nd|rd|th)?\s+(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?,?\s+(\d{4})\b/i.exec(text);
  if (ymd) [y, m, d] = [ymd[1], ymd[2], ymd[3]];
  else if (dmy) [d, m, y] = [dmy[1], dmy[2], dmy[3]];
  else if (named) [d, m, y] = [named[1], MONTHS[named[2].toLowerCase()], named[3]];
  else return null;
  const iso = `${y}-${m.padStart(2, "0")}-${d.padStart(2, "0")}`;
  const t = new Date(`${iso}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === iso ? iso : null;
}

export interface CoeRead { kind: "coe" | "voe" | null; number: string | null; endDate: string | null; how: string }

/** What can be read from the text of an extended CoE / VoE: its kind, its number and its (proposed) end date. Staff check every value. */
// rule-policy: technical plan-last-instalment PLAN-LAST-INSTALMENT (owner 2026-12-22): reading the document only fills the form; the admin checks it; no configurable value.
export function parseCoeText(lines: string[]): CoeRead {
  const text = lines.join("\n");
  const kind = /variation\s+of\s+enrolment|\bVoE\b/i.test(text) ? "voe" : /confirmation\s+of\s+enrolment|\bCoE\b/i.test(text) ? "coe" : null;
  let number: string | null = null;
  for (const line of lines) {
    const m = /\b(?:CoE|VoE)\s*(?:code|number|no\.?|id|#)?\s*[:#-]?\s*([A-Z0-9][A-Z0-9-]{4,24})\b/i.exec(line);
    if (m && /\d/.test(m[1])) { number = m[1].toUpperCase(); break; }
  }
  if (!number) number = /\bE\d{7,9}\b/.exec(text)?.[0] ?? null;
  let endDate: string | null = null;
  for (let i = 0; i < lines.length && !endDate; i++) {
    if (!/(end|finish|completion)\s*date|course\s+end|study\s+end/i.test(lines[i])) continue;
    const after = lines[i].split(/(?:end|finish|completion)\s*date|course\s+end|study\s+end/i).slice(1).join(" ");
    endDate = isoFrom(after) ?? isoFrom(lines[i + 1] ?? "");
  }
  const found = [kind ? "type" : "", number ? "number" : "", endDate ? "end date" : ""].filter(Boolean);
  return { kind, number, endDate, how: found.length ? `Read from the document: ${found.join(", ")}. Check each value.` : "Nothing could be read from the document: type the details." };
}

