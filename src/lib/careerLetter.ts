// CAREER-GUIDED step 3 (owner 2026-12-23: "cover letters in the matching design"): a first version of a cover letter, put together by code from
// what the student already said (their course, finished units, skills, licences, jobs, languages, availability). No AI. The student edits it and
// ticks "This is all true" before it is saved.
import { brandText } from "./brandText";
import type { CareerProfile, LetterStart, SkylineFacts } from "./careerProfile";
import { pickList, type GuideAnswers } from "./careerGuide";
import { contactLines, shownCourses } from "./careerLines";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the four ways to start a letter and their wording; no configurable value.
export const LETTER_STARTS: { id: LetterStart; label: string }[] = [{ id: "job", label: "Applying for a job" }, { id: "new", label: "No experience yet" }, { id: "apprentice", label: "Apprenticeship or trainee" }, { id: "ask", label: "Asking a business about work" }];
export const MAX_LETTERS = 10;
const and = (xs: string[]) => (xs.length < 2 ? xs.join("") : `${xs.slice(0, -1).join(", ")} and ${xs.at(-1)}`);
const lower = (t: string) => (/^[A-Z][a-z]/.test(t) && !/^(?:English|Hindi|Gujarati|Punjabi|Nepali|Mandarin|Vietnamese|Arabic|Microsoft|Excel|Google|Windows|Python|Outlook|White Card)/.test(t) ? t[0].toLowerCase() + t.slice(1) : t);
const an = (t: string) => `${/^[aeiou]/i.test(t) ? "an" : "a"} ${t}`;

export function firstLetter(start: LetterStart, jobTitle: string, employer: string, p: CareerProfile, sky: SkylineFacts, a: GuideAnswers = {}): string {
  const c = shownCourses(p, sky)[0], job = lower(jobTitle.trim()) || "work", at = employer.trim() ? ` at ${employer.trim().split(",")[0]}` : "", contact = contactLines(p, sky);
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const course = !c ? "" : c.status === "completed" ? brandText(` I have completed a ${c.name} at Skyline Institute of Technology.`) : brandText(` I am studying a ${c.name} at Skyline Institute of Technology.`);
  const open = { job: `I am applying for the ${job} role${at}.${course}`, new: `I am applying for the ${job} role${at}. I am new to this kind of work.${course}`, apprentice: `I am looking for an apprenticeship or traineeship as ${an(job)}${at}.${course}`, ask: `I am writing to ask if you have any work for ${an(job)}${at}.${course}` }[start];
  const units = (c?.finishedUnits ?? []).slice(0, 3).map((u) => lower(u.name)), skills = (p.skills ?? []).filter((x) => !x.example && x.name).slice(0, 5).map((x) => lower(x.name)), licences = (p.licences ?? []).filter((x) => x.name).slice(0, 4).map((x) => lower(x.name));
  const jobs = (p.work ?? []).filter((w) => !w.example && w.role).slice(0, 3).map((w) => `${lower(w.role)}${w.employer ? ` at ${w.employer}` : ""}`), languages = (p.languages ?? []).map((l) => l.name).filter(Boolean), when = pickList(a.when).map(lower);
  const reach = [contact.mobile ? `call me on ${contact.mobile}` : "", contact.email ? `email ${contact.email}` : ""].filter(Boolean).join(" or ");
  return [open,
    [units.length ? `The units I have finished include ${and(units)}.` : "", skills.length ? `My skills include ${and(skills)}.` : "", licences.length ? `Licences and tickets I hold: ${and(licences)}.` : ""].filter(Boolean).join(" "),
    jobs.length ? `My work experience: ${and(jobs)}.` : "",
    [when.length ? `I can work ${and(when)}.` : "", languages.length > 1 ? `I speak ${and(languages)}.` : ""].filter(Boolean).join(" "),
    `I would like to meet you.${reach ? ` You can ${reach}.` : ""}`].filter(Boolean).join("\n\n").slice(0, 2000);
}
