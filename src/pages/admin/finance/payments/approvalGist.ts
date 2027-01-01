// APPROVALS-ROWS (owner 2026-12-21): what an approval row shows at a glance, read from the approval's own summary text: the student (or the
// library plan) and the course code in bold, and the change in one line ("$9,500 → $8,000 (−$1,500)", "10 → 12 instalments"). The full
// summary stays in the row's tooltip and in the drawer.
// rule-policy: technical approvals-rows 2026-12-21 owner (APPROVALS-ROWS): display of the approval summary; no configurable value.
import { rtoZone } from "@/lib/brandText";

export interface ApprovalGist { who: string | null; course: string | null; change: string; full: string }

const cents = (text: string) => Math.round(Number(text.replace(/[^\d.-]/g, "")) * 100);
/** "$9,500" for whole dollars, "$9,500.50" otherwise. */
export function dollars(value: number): string {
  const abs = Math.abs(value);
  const text = abs % 100 === 0 ? (abs / 100).toLocaleString("en-AU") : (abs / 100).toLocaleString("en-AU", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
  return `${value < 0 ? "−" : ""}$${text}`;
}
const signed = (value: number) => value === 0 ? "no change" : value < 0 ? dollars(value) : `+${dollars(value)}`;
const arrow = (from: number, to: number) => `${dollars(from)} → ${dollars(to)} (${signed(to - from)})`;
const MONEY = String.raw`-?\$[\d,]+(?:\.\d{2})?`;

export function approvalGist(summary: string | null | undefined): ApprovalGist {
  const full = (summary ?? "").trim();
  let who: string | null = null; let course: string | null = null; let change = "";
  const plan = /^Library plan "(.+?)" v\d+: ([A-Z]{2,}[A-Z0-9]*\d[A-Z0-9]*)/.exec(full);
  const move = /^Move (.+?) \(([^)]*)\) from (.+?) to (.+?)\.(?:\s|$)/.exec(full);
  const forWhom = /\bfor ([^:]+?) \(([^)]*)\)/.exec(full);
  const single = /^(?:Credit note|Write off|Reverse|Bring a friend credit|Custom fee to charge|Waiver of|Reversal of|Commission change|Charge)\b[^:]*? for ([^:()]+?): /.exec(full)
    ?? /^Refund \S+: -?\$[\d,.]+ to (.+?)\. /.exec(full) ?? /^Refund exception: (.+?)(?: · |\. )/.exec(full) ?? /^Refer (.+?)'s debt to an external agency: /.exec(full);
  if (plan) { who = plan[1]; course = plan[2]; }
  else if (move) { who = move[1]; change = `${move[3]} → ${move[4]}`; }
  // a credit note, write-off, fee, refund or debt names the person without a course
  else if (single) { who = single[1].trim(); const sum = new RegExp(MONEY).exec(full.slice(0, single.index + single[0].length)); const why = full.slice(single.index + single[0].length).trim();
    change = [sum ? dollars(cents(sum[0])) : "", why].filter(Boolean).join(" · "); if (change.length > 90) change = `${change.slice(0, 89).trimEnd()}…`; }
  else if (forWhom) { who = forWhom[1]; course = forWhom[2].split(",").pop()!.trim() || null; }

  if (!change) {
    const more = /(\d+) instalments, more than the library plan's (\d+)/.exec(full);
    const offer = new RegExp(`standard (${MONEY}), requested (${MONEY})`).exec(full);
    const fromTo = new RegExp(`(${MONEY})\\s*(?:->|→)\\s*(${MONEY})`).exec(full) ?? new RegExp(`from (${MONEY}) to (${MONEY})`).exec(full);
    const scholarship = new RegExp(`scholarship of (?:AUD )?(${MONEY})`, "i").exec(full);
    const instalments = /(\d+) x (\$[\d,]+(?:\.\d{2})?)\s*(\w+)?/.exec(full);
    if (more) change = `${more[2]} → ${more[1]} instalments`;
    else if (offer) change = arrow(cents(offer[1]), cents(offer[2]));
    else if (fromTo) change = arrow(cents(fromTo[1]), cents(fromTo[2]));
    else if (scholarship) change = `Scholarship ${dollars(-cents(scholarship[1]))}`;
    else if (plan && instalments) change = `${instalments[1]} × ${dollars(cents(instalments[2]))}${instalments[3] ? ` ${instalments[3]}` : ""}`;
    else {
      const after = full.includes(": ") ? full.slice(full.indexOf(": ") + 2) : full;
      change = after.length > 90 ? `${after.slice(0, 89).trimEnd()}…` : after;
    }
  }
  return { who, course, change: change || "—", full };
}

/** The Melbourne calendar day (YYYY-MM-DD) of a timestamp, for the date filter. */
export function melbourneDay(iso: string | null | undefined): string {
  if (!iso) return "";
  const d = new Date(iso); if (Number.isNaN(d.getTime())) return "";
  return new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
