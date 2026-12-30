/**
 * COMPLIANCE-MODULE section 3 (owner 2026-12-23): Compliance › Calendar, the pure part (no network): item filters, the count line,
 * the month grid and the .ics file of the shown items. The items come from public.compliance_calendar (migration
 * 20261224420000_compliance_calendar), the same list the daily email uses.
 */
import { brandText } from "./brandText";
export type CalendarState = "overdue" | "due" | "upcoming" | "done";
export interface CalendarItem {
  key: string; date: string; title: string; source: string; area: string; ownerUser: string | null; owner: string | null;
  state: CalendarState; link: string; detail: string | null;
}
export interface CalendarFilter { search: string; state: string; area: string; owner: string; source: string; mine: boolean; me: string | null; until: string | null }

// rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the sources the calendar reads today; later sections add theirs; no configurable value.
export const SOURCES: [string, string][] = [
  ["policy_review", "Policy review"], ["policy_approval", "Policy approval"], ["risk_review", "Risk review"], ["improvement", "Improvement"],
  ["conflicts", "Conflict declarations"], ["validation", "Validation"], ["trainer_currency", "Trainer currency"], ["nat", "AVETMISS / NAT"],
  ["qi", "Quality Indicators"], ["case", "Complaint, appeal or CRICOS case"],
];
export const sourceName = (id: string) => SOURCES.find(([k]) => k === id)?.[1] ?? id;

// rule-policy: technical compliance-calendar 2026-12-23 owner (COMPLIANCE-MODULE): the four state words and colours, always with the word; no configurable value.
export const CAL_STATE: Record<CalendarState, { label: string; chip: string }> = {
  overdue: { label: "Overdue", chip: "bg-red-100 text-red-800" },
  due: { label: "Due soon", chip: "bg-amber-100 text-amber-800" },
  upcoming: { label: "Upcoming", chip: "bg-background-100 text-foreground-700" },
  done: { label: "Done", chip: "bg-emerald-100 text-emerald-800" },
};

/** The list rule: search, state, area, owner, source, "Only mine"; and up to `until` (overdue items always stay). */
export function filterItems(items: CalendarItem[], f: CalendarFilter): CalendarItem[] {
  const q = f.search.trim().toLowerCase();
  return items.filter((i) =>
    (!q || `${i.title} ${i.owner ?? ""} ${i.detail ?? ""}`.toLowerCase().includes(q))
    && (!f.state || i.state === f.state) && (!f.area || i.area === f.area) && (!f.source || i.source === f.source)
    && (!f.owner || (i.owner ?? "") === f.owner)
    && (!f.mine || (!!f.me && i.ownerUser === f.me))
    && (!f.until || i.state === "overdue" || i.date <= f.until));
}

/** "12 items, 2 overdue, 3 due soon". */
export function countLine(items: CalendarItem[]): string {
  const n = items.length, o = items.filter((i) => i.state === "overdue").length, d = items.filter((i) => i.state === "due").length;
  return `${n} item${n === 1 ? "" : "s"}${o ? `, ${o} overdue` : ""}${d ? `, ${d} due soon` : ""}`;
}

export const addDays = (iso: string, days: number) => { const d = new Date(`${iso}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + days); return d.toISOString().slice(0, 10); };

/** The weeks (Monday first) of the month that holds `month` (YYYY-MM-01), each day with its items. */
export function monthGrid(month: string, items: CalendarItem[]): { date: string; inMonth: boolean; items: CalendarItem[] }[][] {
  const first = new Date(`${month.slice(0, 7)}-01T00:00:00Z`);
  const start = addDays(first.toISOString().slice(0, 10), -((first.getUTCDay() + 6) % 7));
  const weeks: { date: string; inMonth: boolean; items: CalendarItem[] }[][] = [];
  let day = start;
  do {
    const week = [];
    for (let i = 0; i < 7; i++) { week.push({ date: day, inMonth: day.slice(0, 7) === month.slice(0, 7), items: items.filter((x) => x.date === day) }); day = addDays(day, 1); }
    weeks.push(week);
  } while (day.slice(0, 7) === month.slice(0, 7));
  return weeks;
}

const icsText = (s: string) => s.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r?\n/g, "\\n");
/** Folds a content line at 75 octets (RFC 5545 3.1). */
function fold(line: string): string {
  const out: string[] = []; let rest = line;
  while (new TextEncoder().encode(rest).length > 75) {
    let cut = 75; while (new TextEncoder().encode(rest.slice(0, cut)).length > 75) cut--;
    out.push(rest.slice(0, cut)); rest = ` ${rest.slice(cut)}`;
  }
  out.push(rest);
  return out.join("\r\n");
}
/** An iCalendar file of the items: one all-day event each, with its link. */
export function calendarIcs(items: CalendarItem[], origin: string, stamp: string): string {
  const d = (iso: string) => iso.replace(/-/g, "");
  const lines = ["BEGIN:VCALENDAR", "VERSION:2.0", "PRODID:-//Skyline//Compliance calendar//EN", "CALSCALE:GREGORIAN", brandText("X-WR-CALNAME:Skyline compliance")];
  for (const i of items) {
    lines.push("BEGIN:VEVENT", `UID:${i.key.replace(/[^A-Za-z0-9:.-]/g, "-")}@skyline-compliance`, `DTSTAMP:${stamp}`,
      `DTSTART;VALUE=DATE:${d(i.date)}`, `DTEND;VALUE=DATE:${d(addDays(i.date, 1))}`, `SUMMARY:${icsText(i.title)}`,
      `DESCRIPTION:${icsText(`${sourceName(i.source)} · ${CAL_STATE[i.state].label}${i.owner ? ` · Owner: ${i.owner}` : ""}${i.detail ? `\n${i.detail}` : ""}\n${origin}${i.link}`)}`,
      `URL:${origin}${i.link}`, "END:VEVENT");
  }
  lines.push("END:VCALENDAR");
  return `${lines.map(fold).join("\r\n")}\r\n`;
}

/** Addresses typed in the settings drawer: valid ones (at most 10) and the ones that are not email addresses. */
export function parseAddresses(text: string): { ok: string[]; bad: string[] } {
  const parts = text.split(/[,;\s]+/).map((s) => s.trim()).filter(Boolean);
  const ok = [...new Set(parts.filter((p) => /^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(p)).map((p) => p.toLowerCase()))];
  return { ok, bad: parts.filter((p) => !/^[^@\s,;]+@[^@\s,;]+\.[^@\s,;]+$/.test(p)) };
}
