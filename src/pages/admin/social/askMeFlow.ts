// SOCIAL part 10: Ask me. Six kinds of post, three questions each, with ready answers. The first draft is made here from the answers alone, so the
// poster is there at once and also when the AI does not answer. Anything we do not know stays a [gap].
import { brandText } from "../../../lib/brandText";
import type { Look } from "./api";

/** The ready-made car questions are the first organisation's trade; another organisation gets plain ones. */
const other = brandText("SLIT") !== "SLIT";

export interface Draft { big: string; detail: string; next: string; body: string; alt: string; scenes: string[] }
export type TopicId = "tip" | "intake" | "open_day" | "story" | "trainer" | "news";
export interface Course { id: string; name: string; starts: string[] }
export interface Ask { ask: string; ready: string[]; pick?: "course" | "start"; note?: string }
const NEXT: Ask = { ask: "What should people do next?", ready: ["Ask us a question", "Call us", "Fill in our short form", "Come and see us"] };
export const TOPICS: { id: TopicId; label: string; icon: string; asks: [Ask, Ask, Ask] }[] = [
  { id: "tip", label: other ? "Tip" : "Car tip", icon: "ri-tools-line", asks: [{ ask: "What is the tip?", ready: other ? ["Write down one new thing every day", "Check your tools before you start", "Ask when you are not sure"] : ["Check your oil before a long drive", "Look at your tyres every month", "Listen for a new noise from the brakes", "Test your lights before it gets dark"] }, { ask: "What should people know?", ready: other ? ["It takes one minute", "It keeps you safe", "If you are not sure, ask a trainer"] : ["Your car's handbook tells you how", "Use the right oil for your car", "If you are not sure, ask a mechanic"] }, { ...NEXT, ready: ["Save this tip", "Send it to a friend", "Ask us a question"] }] },
  { id: "intake", label: "Next intake", icon: "ri-calendar-check-line", asks: [{ ask: "Which course?", ready: [], pick: "course" }, { ask: "Which start date?", ready: [], pick: "start" }, NEXT] },
  { id: "open_day", label: "Open day", icon: "ri-door-open-line", asks: [{ ask: "What are the main words?", ready: ["Come to our open day", "Meet our trainers", "Bring your questions"] }, { ask: "When and where?", ready: ["[day and time], at our campus"], note: "Write the real day and time." }, NEXT] },
  { id: "story", label: "Student story", icon: "ri-user-star-line", asks: [{ ask: "What is the story about?", ready: ["Meet our student", "A day in class", "Why I started"] }, { ask: "What did the student say?", ready: ["\"[the student's own words]\""], note: "Only their own words. You need their written permission before it goes out." }, NEXT] },
  { id: "trainer", label: "Ask a trainer", icon: "ri-question-answer-line", asks: [{ ask: "What is the question?", ready: other ? ["What will I learn first?", "What do I bring to class?", "What job can I get after this course?"] : ["How do I know my brakes are worn?", "What tools does a new mechanic need?", "When do I change my oil?"] }, { ask: "What does the trainer say?", ready: ["[the trainer's answer]"], note: "Only what the trainer really said." }, { ...NEXT, ready: ["Send us your question", "Come and see us", "Call us"] }] },
  // rule-policy: technical social SOCIAL: fixed; no configurable value.
  { id: "news", label: "News or holiday", icon: "ri-megaphone-line", asks: [{ ask: "What is the news?", ready: ["Our office is closed for the holiday", "Happy holidays from all of us", "We have something new to show you"] }, { ask: "What else should people know?", ready: ["We are closed from [date] to [date]", "We wish you a safe and happy time"] }, { ...NEXT, ready: ["Send us a message", "Call us", "Come and see us"] }] } ];
export const CHANGES = [["shorter", "Shorter"], ["friendlier", "More friendly"], ["leads", "Bring more leads"], ["different", "Different idea"]] as const;
/** A [gap] cut in the middle stays a gap. */
const whole = (s: string) => (s.lastIndexOf("[") > s.lastIndexOf("]") ? `${s}]` : s);
const end = (s: string) => (/[.!?"\]]$/.test(s) ? s : `${s}.`), cut = (s: string, n: number) => { const v = s.replace(/\s+/g, " ").trim(); return v.length <= n ? v : whole(v.slice(0, v.lastIndexOf(" ", n) > 0 ? v.lastIndexOf(" ", n) : n)); };
export const startWords = (d: string) => new Intl.DateTimeFormat("en-AU", { timeZone: "UTC", day: "numeric", month: "long", year: "numeric" }).format(new Date(`${d}T12:00:00Z`));
/** The words for the questions answered so far; an open question shows as nothing yet. */
export function firstDraft(topic: TopicId, answers: string[]): Draft | null {
  const [main = "", detail = "", next = ""] = answers.map((a) => a.trim()); if (!main) return null;
  const intake = topic === "intake", big = cut(intake ? `Start ${main}` : main, 70), small = intake && detail ? `Next start: ${detail}` : detail;
  const body = intake ? [`Do you want to learn ${main}?`, detail && `The next start is ${detail}.`] : [end(main), detail && end(detail)];
  return { big, detail: cut(small, 110), next: cut(next, 32), body: [...body, next && end(next)].filter(Boolean).join("\n\n"), alt: `A picture with the words: ${big}`, scenes: [big, cut(small, 60), cut(next, 60)].filter(Boolean) };
}
export const nextLook = (l: Look): Look => (["orange", "charcoal", "white", "teal"] as Look[])[((["orange", "charcoal", "white", "teal"] as Look[]).indexOf(l) + 1) % 4];
/** Undo and Redo: a list of drafts and where we are. Typing in one box counts as one step. */
export interface Past { list: Draft[]; at: number; hand: string }
export const START: Past = { list: [], at: -1, hand: "" };
export function push(p: Past, d: Draft, hand = ""): Past { const same = !!hand && hand === p.hand && p.at === p.list.length - 1, list = p.list.slice(0, same ? p.at : p.at + 1); list.push(d); const kept = list.slice(-30); return { list: kept, at: kept.length - 1, hand }; }
export const step = (p: Past, n: -1 | 1): Past => (p.list[p.at + n] ? { ...p, at: p.at + n, hand: "" } : p);
/** The lines of the video; a line with a [gap] stops the video. */
export const filmGap = (d: Draft) => /\[[^\]]*\]/.test(d.scenes.join(" "));
export const hasGap = (d: Draft) => /\[[^\]]*\]/.test([d.big, d.detail, d.next].join(" "));
