// ASSISTANT-EVERYWHERE (owner 2026-12-11: "Put chatbot on student and admin page ... chatbot should be enough / I don't want no body to
// fill forms bot should handle with few clicks"): the words the Student and CMS assistants understand, and the day words a chat step
// accepts (today, tomorrow, a weekday, 14/12, 2026-12-14). Pure functions, no provider: nothing typed leaves Skyline.
// rule-policy: technical assistant-everywhere 2026-12-11 owner (ASSISTANT-EVERYWHERE): the assistants' request words and day words; no configurable value.

const pad = (n: number) => String(n).padStart(2, "0");
/** A local date as YYYY-MM-DD. */
export const isoDay = (d: Date) => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const plus = (d: Date, n: number) => { const x = new Date(d.getFullYear(), d.getMonth(), d.getDate()); x.setDate(x.getDate() + n); return x; };
/** "Mon 14 Dec" for a YYYY-MM-DD day. */
export const dayLabel = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString("en-AU", { weekday: "short", day: "numeric", month: "short" });

const WEEKDAYS = ["sunday", "monday", "tuesday", "wednesday", "thursday", "friday", "saturday"];
const MONTHS = ["jan", "feb", "mar", "apr", "may", "jun", "jul", "aug", "sep", "oct", "nov", "dec"];

/** The day a typed answer names, as YYYY-MM-DD, or null. A weekday means the next one (today counts); a day without a year is the
 *  next such day from today. */
export function parseDay(text: string, today: Date): string | null {
  const t = text.trim().toLowerCase().replace(/[,.]/g, " ").replace(/\s+/g, " ");
  if (!t) return null;
  if (t === "today" || t === "now") return isoDay(today);
  if (t === "tomorrow" || t === "tmrw" || t === "tmr") return isoDay(plus(today, 1));
  const wd = WEEKDAYS.findIndex((w) => t === w || t === w.slice(0, 3) || t === `next ${w}` || t === `this ${w}`);
  if (wd >= 0) return isoDay(plus(today, ((wd - today.getDay() + 7) % 7) + (t.startsWith("next ") && wd === today.getDay() ? 7 : 0)));
  const ok = (y: number, m: number, d: number) => {
    const x = new Date(y, m - 1, d);
    return x.getFullYear() === y && x.getMonth() === m - 1 && x.getDate() === d ? isoDay(x) : null;
  };
  const nextOf = (m: number, d: number) => {
    const y = today.getFullYear();
    const first = ok(y, m, d);
    return first && first >= isoDay(today) ? first : ok(y + 1, m, d);
  };
  let m = t.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (m) return ok(Number(m[1]), Number(m[2]), Number(m[3]));
  m = t.match(/^(\d{1,2})[/-](\d{1,2})(?:[/-](\d{2}|\d{4}))?$/);
  if (m) return m[3] ? ok(m[3].length === 2 ? 2000 + Number(m[3]) : Number(m[3]), Number(m[2]), Number(m[1])) : nextOf(Number(m[2]), Number(m[1]));
  m = t.match(/^(?:[a-z]+ )?(\d{1,2})(?:st|nd|rd|th)? ([a-z]{3})[a-z]*(?: (\d{4}))?$/);
  if (m && MONTHS.includes(m[2])) return m[3] ? ok(Number(m[3]), MONTHS.indexOf(m[2]) + 1, Number(m[1])) : nextOf(MONTHS.indexOf(m[2]) + 1, Number(m[1]));
  return null;
}

/** Day chips from a day on: the day itself (Today when it is today), the next day, then the following days (weekends left out). */
export function dayChips(from: Date, today: Date, count = 6): { label: string; value: string }[] {
  const out: { label: string; value: string }[] = [];
  for (let i = 0; out.length < count && i < 21; i++) {
    const d = plus(from, i);
    const v = isoDay(d);
    const named = v === isoDay(today) ? "Today" : v === isoDay(plus(today, 1)) ? "Tomorrow" : "";
    if (!named && (d.getDay() === 0 || d.getDay() === 6)) continue;
    out.push({ label: named || dayLabel(v), value: v });
  }
  return out;
}

/** A ticket's subject from what the person typed: the first sentence, at most 80 characters. */
export function subjectFrom(text: string): string {
  const first = text.trim().split(/(?<=[.!?])\s|\n/)[0].trim();
  return first.length > 80 ? `${first.slice(0, 77).trimEnd()}…` : first;
}

const has = (t: string, re: RegExp) => re.test(t);
const isHelp = (t: string) => !t.trim() || has(t, /^\s*(help|\?|menu|hi|hello|hey|start)\s*[?!.]*\s*$/) || has(t, /what can (you|u) do/);

export type StudentIntent =
  | { kind: "help" } | { kind: "due" } | { kind: "classes"; when: "today" | "tomorrow" | "week" | "next" } | { kind: "fees" }
  | { kind: "attendance" } | { kind: "assessments" } | { kind: "leave" } | { kind: "myLeave" } | { kind: "ticket" } | { kind: "feeRequest" }
  | { kind: "go"; to: string; label: string } | { kind: "unknown" };

/** What a student asked for. The most specific requests are matched first. */
export function parseStudentIntent(input: string): StudentIntent {
  const t = ` ${input.toLowerCase().replace(/\s+/g, " ").trim()} `;
  if (isHelp(t)) return { kind: "help" };
  if (has(t, /\b(my|show|see|cancel|withdraw)\b.*\bleave (requests?|applications?)\b/) || has(t, /\bwithdraw\b.*\bleave\b/)) return { kind: "myLeave" };
  if (has(t, /\b(leave|absent|absence|sick|day off|days off|can'?t come|cannot come|won'?t come|miss (a |my )?class)\b/)) return { kind: "leave" };
  if (has(t, /\b(refund|extension|hardship|waiver|payment plan|incorrect invoice|wrong invoice|paid already|made a payment)\b/)) return { kind: "feeRequest" };
  if (has(t, /\b(ticket|support|complain|complaint|question for|contact (the )?college|ask (the )?college|problem|issue)\b/)) return { kind: "ticket" };
  if (has(t, /\b(due|to ?do|todo|pending|what should i do|what'?s next|anything for me|urgent|overdue)\b/)) return { kind: "due" };
  if (has(t, /\b(fees?|pay|payment|payments|invoice|invoices|owe|balance|instalment|installment)\b/)) return { kind: "fees" };
  if (has(t, /\b(attendance|attended|present|absences)\b/)) return { kind: "attendance" };
  if (has(t, /\b(assessments?|assignments?|results?|workbook|submit|resubmit|marks?|grades?)\b/)) return { kind: "assessments" };
  if (has(t, /\b(class|classes|timetable|schedule|lesson|lessons|room|trainer)\b/)) {
    return { kind: "classes", when: has(t, /\btoday\b/) ? "today" : has(t, /\btomorrow\b/) ? "tomorrow" : has(t, /\bnext\b/) ? "next" : "week" };
  }
  // rule-policy: technical cert-share 2026-12-22 owner (CERT-SHARE): "my certificate" opens My certificates; no configurable value.
  if (has(t, /\b(certificates?|statement of attainment|transcript)\b/)) return { kind: "go", to: "/agency/certificates", label: "My certificates" };
  if (has(t, /\b(defer|deferral|pause|qualification|extend|extension of)\b/)) return { kind: "go", to: "/agency/qualification", label: "My Qualification" };
  if (has(t, /\b(learning|course material|resources?|practice|practise)\b/)) return { kind: "go", to: "/agency/learning", label: "My learning" };
  if (has(t, /\b(hours|work placement|placement)\b/)) return { kind: "go", to: "/agency/hours", label: "My hours" };
  if (has(t, /\b(message|messages|inbox|chat with)\b/)) return { kind: "go", to: "/agency/messages", label: "Messages" };
  if (has(t, /\b(profile|address|phone|email|details)\b/)) return { kind: "go", to: "/agency/profile", label: "My profile" };
  return { kind: "unknown" };
}

export type AdminIntent =
  | { kind: "help" } | { kind: "today" } | { kind: "leave" } | { kind: "reschedule" } | { kind: "tickets" } | { kind: "toReview" }
  | { kind: "student"; query: string } | { kind: "application"; query: string } | { kind: "go"; to: string; label: string };

const ADMIN_FILLER = new Set([
  "a", "an", "the", "of", "for", "to", "me", "my", "is", "are", "where", "what", "whats", "what's", "show", "find", "search", "look", "lookup",
  "up", "check", "status", "application", "applications", "app", "student", "students", "please", "pls", "plz", "can", "you", "u", "i", "want",
  "need", "see", "get", "open", "about", "on", "with", "in", "and", "details", "record", "profile",
]);
/** The name, email, number or reference left once the request words are taken out. */
export const adminQuery = (text: string) =>
  text.toLowerCase().replace(/[?!,;:]+|\.(?=\s|$)/g, " ").split(/\s+/).filter((w) => w && !ADMIN_FILLER.has(w)).join(" ").trim();

/** What a CMS user asked for. */
export function parseAdminIntent(input: string): AdminIntent {
  const t = ` ${input.toLowerCase().replace(/\s+/g, " ").trim()} `;
  if (isHelp(t)) return { kind: "help" };
  if (has(t, /\b(today|waiting|to ?do|todo|what needs|needs me|my action|pending|queue|inbox|approvals?)\b/) && !has(t, /\b(leave|absence|reschedule|ticket)/)) return { kind: "today" };
  if (has(t, /\b(leave|absence|absences|absent)\b/)) return { kind: "leave" };
  if (has(t, /\b(reschedule|move a class|moved class|class moves?|class changes?)\b/)) return { kind: "reschedule" };
  if (has(t, /\b(tickets?|support|help ?desk)\b/)) return { kind: "tickets" };
  if (has(t, /\b(to review|new applications|submitted|review applications?)\b/)) return { kind: "toReview" };
  if (has(t, /\b(batches|batch list|cohorts?)\b/)) return { kind: "go", to: "/admin/lms/cohorts", label: "Batches" };
  if (has(t, /\b(payments?|invoices?|finance)\b/)) return { kind: "go", to: "/admin/finance/payments", label: "Payments" };
  if (has(t, /\b(attendance|registers?)\b/)) return { kind: "go", to: "/admin/lms/attendance", label: "Attendance" };
  if (has(t, /\b(assessments?|marking|office use)\b/)) return { kind: "go", to: "/admin/assessments", label: "Assessments" };
  if (has(t, /\b(new application|add application|enrol a student|enroll a student)\b/)) return { kind: "go", to: "/admin/applications/new", label: "New application" };
  if (has(t, /\b(application|applications|app|ref|reference)\b/) || has(t, /\b[a-z]{2,4}-?\d{4,}\b/)) return { kind: "application", query: adminQuery(input) };
  return { kind: "student", query: adminQuery(input) };
}
