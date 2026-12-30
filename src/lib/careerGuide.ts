// CAREER-GUIDED step 2 (owner 2026-12-23): the resume questions. Pure helpers (no database client), so the offline tests can import them.
// The topics and their order are fixed here. The resume is put together by code from what the student tapped, typed or confirmed: nothing
// is written that they did not give. Saved profiles stay as they are: only the parts whose answers the student changed are written.
import { brandText } from "./brandText";
import type { CareerProfile, CareerWork, SkylineFacts } from "./careerProfile";
import { REMOVED, isForeign, isOrder, scrub } from "../../supabase/functions/_shared/career-truth";
import { looksForeign } from "../../supabase/functions/_shared/career-improve";
import { shownCourses } from "./careerLines";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the resume questions, their order, choices and wording; no configurable value.
export const MAX_JOBS = 4;
export type GuideText = { text: string; fin?: string[] | null };
export type GuidePick = { pick: string[]; own: string };
type JobKey = { role: string; employer: string };
export type GuideJob = { title: string; place: string; when: string; text: string; fin?: string[] | null; was?: JobKey };
export type PickTopic = "want" | "tools" | "tickets" | "langs" | "when";
export type TextTopic = "course" | "help";
export type GuideTopic = PickTopic | TextTopic | "had" | "jobs" | "about";
export type GuideStep = "start" | "want" | "had" | "job" | "day" | "more" | "course" | "tools" | "tickets" | "help" | "langs" | "when" | "about" | "check";
export type GuideAnswers = {
  at?: { step: GuideStep; job: number }; want?: GuidePick; had?: "au" | "os" | "no"; jobs?: GuideJob[]; jobsBase?: JobKey[];
  course?: GuideText; tools?: GuidePick; tickets?: GuidePick; help?: GuideText; langs?: GuidePick; when?: GuidePick; about?: GuideText;
  autoAbout?: string; changed?: GuideTopic[]; options?: { course: string; want: string[]; tools: string[] }; made?: string;
};
export const blankJob = (): GuideJob => ({ title: "", place: "", when: "", text: "" });

// ---------------------------------------------------------------- the questions
export function guideSteps(a: GuideAnswers): GuideStep[] {
  return ["want", "had", ...(a.had === "au" || a.had === "os" ? ["job", "day", "more"] as GuideStep[] : []), "course", "tools", "tickets", "help", "langs", "when"];
}
export const QUESTIONS: Record<Exclude<GuideStep, "start" | "check">, { q: string; hint: string }> = {
  want: { q: "What job do you want?", hint: "Pick one or more." },
  had: { q: "Have you had a job before?", hint: "Any job counts, big or small." },
  job: { q: "Tell me about the job", hint: "Start with your latest one." },
  day: { q: "What did you do on a normal day?", hint: "Use your own words. Spelling does not matter." },
  more: { q: "Any other jobs?", hint: "Add up to four. Old and short jobs count too." },
  course: { q: "What have you made or practised in your course?", hint: "Use your own words." },
  tools: { q: "What tools or software can you use?", hint: "Pick all that are true." },
  tickets: { q: "Do you have any of these now?", hint: "Pick only what you hold today." },
  help: { q: "Have you helped family, friends or the community?", hint: "Fixing, cooking, driving, events. It all counts." },
  langs: { q: "What languages do you speak?", hint: "Pick all that you speak." },
  when: { q: "When can you work?", hint: "Pick all that suit you." },
  about: { q: "About me", hint: "The first lines of your resume. Change anything you like." },
};
/** "Help me answer": three short prompts, no AI. */
export const TIPS: Record<"day" | TextTopic, string[]> = {
  day: ["What did you do first each day?", "Who did you help?", "Did anyone trust you with something extra?"],
  course: ["What did you make, fix, plan or write?", "Did you follow a plan or instructions?", "Were you alone or with others?"],
  help: ["Did you fix, cook or carry something?", "Did you help at an event?", "Does your family rely on you for something?"],
};

type Choices = { want: string[]; tools: string[]; tickets: string[] };
const CHOICES: Record<string, Choices> = {
  CPC: { want: ["Carpentry labourer", "Apprentice carpenter", "Construction labourer", "Trades assistant", "Site labourer"], tools: ["Hand tools", "Tape and level", "Drill", "Circular saw", "Nail gun", "Ladder"], tickets: ["White Card", "Driver licence", "Own car", "First aid", "Forklift licence", "Working at heights"] },
  MSF: { want: ["Cabinet maker's assistant", "Apprentice cabinet maker", "Furniture assembler", "Workshop assistant", "Joinery labourer"], tools: ["Hand tools", "Table saw", "Router", "Drill", "Sander", "Clamps"], tickets: ["Driver licence", "White Card", "Own car", "First aid", "Forklift licence"] },
  AUR: { want: ["Apprentice mechanic", "Workshop assistant", "Tyre fitter", "Car detailer", "Service assistant"], tools: ["Hand tools", "Torque wrench", "Car hoist", "Scan tool", "Tyre changer", "Battery tester"], tickets: ["Driver licence", "Own car", "First aid", "Forklift licence", "White Card"] },
  RII: { want: ["Civil labourer", "Site assistant", "Project assistant", "Trainee supervisor", "Survey assistant"], tools: ["Microsoft Excel", "Microsoft Project", "AutoCAD", "Laser level", "Tape and level", "Site plans"], tickets: ["White Card", "Driver licence", "Own car", "First aid", "Traffic control ticket"] },
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  BSB: { want: ["Office assistant", "Receptionist", "Customer service officer", "Administration officer", "Team leader"], tools: ["Microsoft Word", "Microsoft Excel", "PowerPoint", "Outlook email", "Google Docs", "Cash register"], tickets: ["Driver licence", "Own car", "First aid", "Police check", "Working with Children Check"] },
  ICT: { want: ["IT support officer", "Help desk assistant", "Junior web developer", "Computer technician", "Data entry officer"], tools: ["Windows", "Microsoft 365", "HTML and CSS", "Networking tools", "SQL", "Python"], tickets: ["Driver licence", "Own car", "Police check", "First aid"] },
};
const ANY: Choices = { want: ["Customer service assistant", "Shop assistant", "Warehouse assistant", "Office assistant", "Kitchen hand"], tools: ["Computer", "Microsoft Word", "Microsoft Excel", "Cash register", "Email", "Hand tools"], tickets: ["Driver licence", "Own car", "First aid", "White Card", "Police check"] };
const LANGS = ["English", "Hindi", "Gujarati", "Punjabi", "Nepali", "Mandarin", "Vietnamese", "Arabic"];
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
const TIMES = ["Weekdays", "Weekends", "Early mornings", "Evenings", "Course breaks"];

export const courseOf = (profile: CareerProfile, sky: SkylineFacts) => shownCourses(profile, sky)[0] ?? null;
/** What the student may tap: their own course's choices, AI's when they were made for this same course, then anything they already have. */
export function choicesFor(topic: PickTopic, a: GuideAnswers, courseCode: string | undefined): string[] {
  const standard = CHOICES[(courseCode ?? "").slice(0, 3).toUpperCase()] ?? ANY;
  const ai = a.options && a.options.course === (courseCode ?? "") ? a.options : null;
  const base = topic === "want" ? ai?.want ?? standard.want : topic === "tools" ? ai?.tools ?? standard.tools : topic === "tickets" ? standard.tickets : topic === "langs" ? LANGS : TIMES;
  return [...base, ...(a[topic]?.pick ?? []).filter((x) => !base.includes(x))];
}

// ---------------------------------------------------------------- reading the answers
const tidy = (t: string) => { const s = t.trim().replace(/\s+/g, " "); return s ? s[0].toUpperCase() + s.slice(1) : ""; };
/** Text for the resume: without phone numbers, emails, addresses or identity details typed by mistake. */
const CONTACT = /\b(?:call|phone|mobile|e-?mail|mail|contact|text me|whatsapp|reach|ring|address|number)\b/i;
const clean = (t: string) => scrub(t).split(/(?<=[,;.\n])/).filter((x) => !(x.includes(REMOVED) && CONTACT.test(x))).join("").replaceAll(REMOVED, " ").replace(/\s+([,.;])/g, "$1").replace(/[ \t]{2,}/g, " ").replace(/^[\s,;.-]+|[\s,;-]+$/g, "");
/** The resume prints English letters only, so text in another language waits for its English. */
export const needsEnglish = (t: string) => looksForeign(t);
export const pickList = (p: GuidePick | undefined): string[] => [...(p?.pick ?? []), ...(p?.own ?? "").split(/[,;\n]+/).map((x) => tidy(clean(x))).filter((x) => x && !isForeign(x))]
  .filter((x, i, l) => x && l.findIndex((y) => y.toLowerCase() === x.toLowerCase()) === i).slice(0, 30);
/** The confirmed lines, else the student's own words, one line per sentence. */
export function textLines(t: { text: string; fin?: string[] | null } | undefined): string[] {
  if (!t) return [];
  const lines = t.fin?.length ? t.fin : needsEnglish(t.text) ? [] : scrub(t.text).split(/\n+|(?<=[.!?;])\s+/).filter((x) => !(x.includes(REMOVED) && CONTACT.test(x) && !x.includes(",")));
  return lines.filter((x) => !isOrder(x)).map((x) => tidy(clean(x).replace(/[.;]+$/, ""))).filter((x) => /\p{L}/u.test(x) && !isForeign(x));
}
export const realJobs = (a: GuideAnswers) => (a.had === "au" || a.had === "os" ? a.jobs ?? [] : []).filter((j) => j.title.trim() || j.place.trim() || j.text.trim());
const printable = (t: string) => { const c = tidy(clean(t)); return isForeign(c) ? "" : c; };
/** Whatever still stops an answer from being printed, in the student's words. */
export function openProblems(a: GuideAnswers): Partial<Record<GuideTopic, string>> {
  const out: Partial<Record<GuideTopic, string>> = {};
  const jobs = realJobs(a);
  if (jobs.some((j) => !j.title.trim())) out.jobs = "Add the job title";
  else if (jobs.some((j) => needsEnglish(j.title) || needsEnglish(j.place) || needsEnglish(j.when) || (needsEnglish(j.text) && !j.fin?.length))) out.jobs = "Needs English";
  for (const k of ["course", "help"] as const) if (a[k]?.text && needsEnglish(a[k]!.text) && !a[k]!.fin?.length) out[k] = "Needs English";
  for (const k of ["want", "tools", "tickets", "langs", "when"] as const) if (a[k]?.own && needsEnglish(a[k]!.own)) out[k] = "Needs English";
  if (!pickList(a.tools).length) out.tools ??= "Add at least one";
  return out;
}

const lowerFirst = (t: string) => (/^[A-Z][a-z]/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const either = (xs: string[], word: string) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} ${word} ${xs[xs.length - 1]}`);
/** About me from the facts alone: course, jobs held, the job wanted, when they can work. */
export function composeAbout(a: GuideAnswers, profile: CareerProfile, sky: SkylineFacts): string {
  const c = courseOf(profile, sky), want = pickList(a.want).map(lowerFirst), when = pickList(a.when).map(lowerFirst);
  const titles = realJobs(a).map((j) => printable(j.title)).filter(Boolean).map(lowerFirst).filter((x, i, l) => l.indexOf(x) === i);
  const loose = want.some((w) => /^(?:any|a |an |full|part|casual|anything)/i.test(w));
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  return [c ? (c.status === "completed" ? brandText(`Completed ${c.name} at SLIT.`) : brandText(`Currently studying ${c.name} at SLIT.`)) : "",
    titles.length ? `Work experience: ${either(titles, "and")}.` : "", want.length ? `Looking for ${loose ? "" : "work as "}${either(want, "or")}.` : "",
    when.length ? `Available: ${either(when, "and")}.` : ""].filter(Boolean).join(" ");
}
/** The student's own About me is never replaced; one Skyline put together follows the answers. */
export function aboutText(a: GuideAnswers, profile: CareerProfile, sky: SkylineFacts): string {
  if (a.changed?.includes("about") && a.about?.text.trim()) return clean(a.about.text);
  const own = profile.about && !profile.about.example ? profile.about.text.trim() : "";
  return own && own !== a.autoAbout ? own : composeAbout(a, profile, sky);
}

// ---------------------------------------------------------------- the saved profile <-> the questions
const COURSE_TITLE = "Course practice", HELP_TITLE = "Helping family and community";
const placeOf = (w: CareerWork) => [w.employer, w.place].filter(Boolean).join(", ");
const whenOf = (w: CareerWork) => [w.from, w.to].filter(Boolean).join(" to ");
const keyOf = (w: CareerWork): JobKey => ({ role: w.role ?? "", employer: w.employer ?? "" });
const sameJob = (w: CareerWork, k: JobKey | undefined) => !!k && (w.role ?? "") === k.role && (w.employer ?? "") === k.employer;
const asLines = (t: string | undefined) => (t ?? "").split("\n").map((x) => x.trim()).filter(Boolean);

/** The questions filled in from the saved profile, except those the student is still changing. */
export function syncAnswers(saved: GuideAnswers, profile: CareerProfile): GuideAnswers {
  const a: GuideAnswers = structuredClone(saved ?? {}), busy = (t: GuideTopic) => (a.changed ?? []).includes(t);
  const work = (profile.work ?? []).filter((w) => !w.example && w.role);
  if (!busy("jobs") && a.had !== "no") {
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    a.jobs = work.slice(0, MAX_JOBS).map((w) => ({ title: w.role, place: placeOf(w), when: whenOf(w), text: w.duties ?? "", fin: asLines(w.duties).length ? asLines(w.duties) : null, was: keyOf(w) }));
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    a.jobsBase = work.slice(0, MAX_JOBS).map(keyOf);
    if (work.length && !a.had) a.had = work.every((w) => w.kind === "overseas") ? "os" : "au";
  }
  const fill = (t: PickTopic, names: string[]) => { if (!busy(t)) a[t] = { pick: names, own: "" }; };
  fill("tools", (profile.skills ?? []).filter((s) => !s.example && s.name).map((s) => s.name));
  fill("tickets", (profile.licences ?? []).map((l) => l.name).filter(Boolean));
  fill("langs", (profile.languages ?? []).map((l) => l.name).filter(Boolean));
  if (!busy("course")) { const p = (profile.projects ?? []).find((x) => x.title === COURSE_TITLE && !x.example); a.course = p?.detail ? { text: p.detail, fin: asLines(p.detail) } : { text: "" }; }
  if (!busy("help")) { const v = (profile.volunteering ?? []).find((x) => x.role === HELP_TITLE); a.help = v?.detail ? { text: v.detail, fin: asLines(v.detail) } : { text: "" }; }
  return a;
}

const splitPlace = (t: string) => { const [employer, ...rest] = printable(t).split(","); return { employer: employer.trim() || undefined, place: rest.join(",").trim() || undefined }; };
const splitWhen = (t: string) => { const c = clean(t), m = c.match(/^(.+?)\s*(?:\bto\b|\buntil\b|\btill\b|[–—]|\s-\s|(?<=\d{4})-(?=\d{4}|now))\s*(.+)$/i);
  if (isForeign(c)) return { from: undefined, to: undefined };
  return m ? { from: tidy(m[1]), to: tidy(m[2]) } : { from: tidy(c) || undefined, to: undefined }; };

/** The profile with the changed answers put in. Parts the student did not touch, and everything the questions do not ask, stay as saved. */
export function applyAnswers(profile: CareerProfile, a: GuideAnswers, sky: SkylineFacts): CareerProfile {
  const next: CareerProfile = structuredClone(profile), changed = (t: GuideTopic) => (a.changed ?? []).includes(t);
  if (changed("jobs") || changed("had")) {
    const base = a.jobsBase ?? [], left = [...(profile.work ?? []).filter((w) => !w.example)];
    const jobs = a.had === "au" || a.had === "os" ? (a.jobs ?? []).filter((j) => printable(j.title)) : [];
    const made = jobs.map((j): CareerWork => {
      const at = left.findIndex((w) => sameJob(w, j.was)), old = at >= 0 ? left.splice(at, 1)[0] : null;
      const duties = textLines(j).join("\n");
      return { ...(old ?? {}), role: printable(j.title), ...(old && placeOf(old) === j.place ? {} : splitPlace(j.place)), ...(old && whenOf(old) === j.when ? {} : splitWhen(j.when)), duties: duties || (old && needsEnglish(j.text) ? old.duties : undefined) };
    });
    next.work = [...made, ...left.filter((w) => !base.some((b) => sameJob(w, b)))].slice(0, 30);
  }
  if (changed("tools")) next.skills = pickList(a.tools).map((name) => ({ name }));
  if (changed("tickets")) next.licences = pickList(a.tickets).map((name) => (profile.licences ?? []).find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? { name });
  if (changed("langs")) next.languages = pickList(a.langs).map((name) => (profile.languages ?? []).find((l) => l.name.toLowerCase() === name.toLowerCase()) ?? { name });
  if (changed("course")) {
    const detail = textLines(a.course).join("\n"), rest = (profile.projects ?? []).filter((x) => !x.example && x.title !== COURSE_TITLE);
    next.projects = detail ? [{ title: COURSE_TITLE, detail }, ...rest].slice(0, 30) : rest;
  }
  if (changed("help")) {
    const detail = textLines(a.help).join("\n"), rest = (profile.volunteering ?? []).filter((x) => x.role !== HELP_TITLE);
    next.volunteering = detail ? [{ role: HELP_TITLE, detail }, ...rest].slice(0, 30) : rest;
  }
  const about = aboutText(a, profile, sky);
  if (about && about !== profile.about?.text) next.about = { text: about.slice(0, 1200) };
  return next;
}
/** What is kept once the resume is made: nothing is being changed any more; a written-by-Skyline About me is remembered as such. */
export function madePatch(a: GuideAnswers, profile: CareerProfile, sky: SkylineFacts): GuideAnswers {
  const text = aboutText(a, profile, sky), auto = !(a.changed?.includes("about") && a.about?.text.trim()) && text === composeAbout(a, profile, sky);
  return { changed: [], at: { step: "check", job: 0 }, autoAbout: auto ? text : "", made: new Date().toISOString() };
}
