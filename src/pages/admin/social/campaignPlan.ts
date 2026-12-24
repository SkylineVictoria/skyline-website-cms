// SOCIAL part 7: turns the answers of a campaign into its posts. Only facts from the answers and the course are used; anything we do not know stays a [gap].
import { addDays, dayName } from "./days";
import type { PlatformId } from "./model";
import type { Look } from "./api";
export type Kind = "intake" | "open_day" | "bring_back" | "next_course" | "stories" | "news";
export type Question = "course" | "place" | "permission" | "people" | "news" | "audience" | "reason" | "start" | "length" | "often" | "ads" | "next" | "who";
export const KINDS: { id: Kind; label: string; icon: string; asks: Question[] }[] = [
  { id: "intake", label: "Fill an intake", icon: "ri-calendar-check-line", asks: ["course", "audience", "reason", "start", "length", "often", "ads", "next", "who"] },
  { id: "open_day", label: "Open day", icon: "ri-door-open-line", asks: ["place", "audience", "start", "often", "ads", "next", "who"] },
  { id: "bring_back", label: "Bring back old enquiries", icon: "ri-user-received-line", asks: ["course", "people", "reason", "start", "length", "next", "who"] },
  { id: "next_course", label: "Promote a next course", icon: "ri-arrow-right-up-line", asks: ["course", "reason", "start", "length", "next", "who"] },
  { id: "stories", label: "Student stories", icon: "ri-user-star-line", asks: ["permission", "course", "start", "length", "often", "next", "who"] },
  { id: "news", label: "Announcement", icon: "ri-megaphone-line", asks: ["news", "start", "next", "who"] } ];
/** Who it is for. A fixed list: never by nationality, race, religion or visa status. */
export const AUDIENCES = { anyone: "Anyone", school: "People who finished school", career: "People who want a new career", trade: "People already in the trade" } as const;
export const NEXT = { enquire: "Fill in our short form", call: "Call us", visit: "Come and see us", message: "Send us a message" } as const;
export const REASONS = ["It is a good time to learn something new", "Learn by doing", "Get a qualification that is recognised in Australia"];
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export interface Answers { kind: Kind; courseId: string; startDate: string; audience: keyof typeof AUDIENCES | ""; reason: string; date: string; time: string; place: string; news: string; permissionIds: string[]; start: string; weeks: number; perWeek: number; next: keyof typeof NEXT | ""; ownerId: string; agreed: boolean }
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const NONE: Omit<Answers, "kind"> = { courseId: "", startDate: "", audience: "", reason: "", date: "", time: "10:00", place: "", news: "", permissionIds: [], start: "", weeks: 4, perWeek: 2, next: "", ownerId: "", agreed: false };
export interface Facts { course: string; phone: string; address: string; today: string; now: string; platforms: PlatformId[] }
export interface Planned { day: string; time: string; title: string; body: string; bigWords: string; alt: string; look: Look; enquire: boolean; people: "none" | "yes"; permissionIds: string[]; platforms: PlatformId[] }

const AT = "17:30", LOOKS: Look[] = ["orange", "charcoal", "teal", "white"];
const weekday = (d: string) => (new Date(`${d}T12:00:00Z`).getUTCDay() + 6) % 7 + 1;
const WHEN: Record<number, number[]> = { 1: [3], 2: [2, 4], 3: [1, 3, 5] };
/** The last day of the campaign. */
export function lastDay(a: Answers): string {
  if (a.kind === "news") return a.start; if (a.kind === "open_day") return a.date;
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const end = addDays(a.start, a.weeks * 7 - 1); return a.kind === "intake" && a.startDate && end >= a.startDate ? addDays(a.startDate, -1) : end;
}
/** The first day a post can still go out. */
// rule-policy: technical social SOCIAL: fixed; no configurable value.
export const firstDay = (a: Answers, f: Facts) => (a.start === f.today && f.now >= AT ? addDays(a.start, 1) : a.start);
export function planDays(a: Answers, f: Facts): string[] {
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const from = firstDay(a, f), to = a.kind === "open_day" ? addDays(a.date, -1) : lastDay(a); if (!a.start || !to || from > to) return a.kind === "news" && a.start ? [from] : [];
  if (a.kind === "news") return [from];
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  const days: string[] = [], on = WHEN[a.kind === "bring_back" || a.kind === "next_course" ? 1 : a.perWeek] ?? WHEN[2];
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  for (let d = from; d <= to; d = addDays(d, 1)) if (on.includes(weekday(d))) days.push(d);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (a.kind === "open_day" && days[days.length - 1] !== to) days.push(to); if (!days.length) days.push(from); return days;
}
const HELLO = { anyone: "", school: "Finished school? ", career: "Want a new career? ", trade: "Already in the trade? ", "": "" };
const nextWords = (a: Answers, f: Facts) => ({ enquire: "Ask us here:", call: `Call us on ${f.phone || "[phone number]"}.`, visit: `Come and see us at ${f.address || "[our address]"}.`, message: "Send us a message.", "": "" })[a.next];
const day = (d: string) => dayName(d, true), full = (d: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${d}T12:00:00Z`));
/** Words for the nth post: [words on the picture, message]. */
function words(a: Answers, f: Facts, on: string): [string, string][] {
  const c = f.course, r = a.reason.trim().replace(/[.!]+$/, ""), why = r ? `${r}.` : "";
  if (a.kind === "news") return [[a.news.trim().split(/(?<=[.!?])\s|\n/)[0].slice(0, 80), a.news.trim()]];
  if (a.kind === "open_day") {
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    const w = `${day(a.date)} at ${a.time}`, soon = addDays(on, 1) === a.date;
    if (soon) return [["Open day is tomorrow", `Our open day is tomorrow, ${w}.\n\nPlace: ${a.place}`]];
    return [["Come to our open day", `Come to our open day.\n\n${w}\n${a.place}`], ["Meet our trainers", `Come and meet our trainers at our open day on ${w}.\n\nPlace: ${a.place}`], ["Bring your questions", `Do you have questions about our courses? Bring them to our open day.\n\n${w}\n${a.place}`], ["Bring a friend", `Our open day is on ${w}. Bring a friend or your family.\n\nPlace: ${a.place}`]];
  }
  if (a.kind === "stories") return [["Meet our student", `"[the student's own words]"\n\nA story from ${c}.`], ["A day in class", `What is a day in ${c} like? One of our students tells us:\n\n"[the student's own words]"`], ["Why I started", `Why did you start ${c}?\n\n"[the student's own words]"`], ["What I learned", `What did you learn this week in ${c}?\n\n"[the student's own words]"`]];
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  if (a.kind === "bring_back") return [["Still thinking about it?", `Did you ask us about ${c} before? You can still ask us anything.\n\n${why}`], ["Your question is welcome", `Is something stopping you from starting ${c}? Tell us and we will answer.\n\n${why}`], ["Talk to us again", `Things change. If ${c} is on your mind again, we are happy to talk.\n\n${why}`]];
  if (a.kind === "next_course") return [["What is next for you?", `Finishing a course soon? Your next step could be ${c}.\n\n${why}`], ["Keep learning", `You can keep learning after your course. Ask us about ${c}.\n\n${why}`], ["Ready for the next step?", `Do you want to go further? See if ${c} is right for you.\n\n${why}`]];
  const left = Math.round((Date.parse(a.startDate) - Date.parse(on)) / 604800000), s = full(a.startDate);
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  return [[`Start on ${s}`, `The next start of ${c} is ${s}.\n\n${why}`], ["Is this course for you?", `Not sure if ${c} is for you? Ask us your questions before you choose.\n\nNext start: ${s}`], [left > 1 ? `${left} weeks to go` : "Starting very soon", `${c} starts on ${s}.\n\n${why}`],
    ["What will you learn?", `See what you learn in ${c} and ask us about it.\n\nNext start: ${s}`], ["Make your plan", `Plan ahead: ${c} starts on ${s}.\n\n${why}`], ["Talk to a real person", `Do you want to know more about ${c}? A person from our team will answer you.\n\nNext start: ${s}`]];
}
export function makePlan(a: Answers, f: Facts): Planned[] {
  return planDays(a, f).map((d, i) => {
    const all = words(a, f, d), [big, body] = all[i % all.length], hello = a.audience ? HELLO[a.audience] : "", story = a.kind === "stories";
    return { day: d, time: AT, title: big, bigWords: big, body: `${hello}${body.trim()}\n\n${nextWords(a, f)}`.trim(), alt: `A picture with the words: ${big}`, look: LOOKS[i % LOOKS.length], enquire: a.next === "enquire", people: story ? "yes" : "none", permissionIds: story ? a.permissionIds : [], platforms: f.platforms };
  });
}
export const campaignName = (a: Answers, f: Facts) => `${KINDS.find((k) => k.id === a.kind)!.label}: ${a.kind === "news" ? a.news.trim().slice(0, 50) : a.kind === "open_day" ? dayName(a.date) : a.kind === "intake" ? `${f.course}, ${dayName(a.startDate)}` : f.course}`.slice(0, 120);
/** What still has to be answered on this screen; empty = go on. */
export function missing(q: Question, a: Answers, f: Facts, people: number | null): string {
  switch (q) {
    case "course": return !a.courseId ? "Choose the course." : a.kind === "intake" && !a.startDate ? "Choose the start date." : "";
    case "place": return !a.date ? "Choose the day." : a.date <= f.today ? "Choose a day after today." : !a.time ? "Choose the time." : a.place.trim() ? "" : "Write the place.";
    case "permission": return a.permissionIds.length ? "" : "Choose the written permission of the student.";
    case "people": return people === null ? "One moment." : !people ? "Nobody can be called for this course yet." : a.agreed ? "" : "Tick the box.";
    case "news": return a.news.trim() ? "" : "Write your news.";
    case "audience": return a.audience ? "" : "Choose who it is for.";
    case "reason": return a.reason.trim() ? "" : "Choose or write a reason.";
    // rule-policy: technical social SOCIAL: fixed; no configurable value.
    case "start": return !a.start ? "Choose the first day." : a.start < f.today ? "Choose today or later." : a.kind === "open_day" && a.start >= a.date ? "Start before the open day." : a.kind === "intake" && a.start >= a.startDate ? "Start before the course starts." : a.start > addDays(f.today, 300) ? "Choose an earlier day." : a.kind === "open_day" && a.date > addDays(a.start, 120) ? "Start within four months of the open day." : planDays(a, f).length ? "" : "Choose another day.";
    case "next": return a.next ? "" : "Choose what people should do."; case "who": return a.ownerId ? "" : "Choose who follows up.";
    default: return "";
  }
}
