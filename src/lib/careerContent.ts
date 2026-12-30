// CAREER-GUIDED step 3 (owner 2026-12-23): what a resume or a cover letter says, the same for every design, in PDF and in Word. Only the
// saved profile and Skyline's facts: finished units are listed as finished units; nothing is added here.
import { brandText } from "./brandText";
import type { CareerLetter, CareerProfile, SkylineFacts } from "./careerProfile";
import { contactLines, shownCourses } from "./careerLines";

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): resume and letter content and wording; no configurable value.
export type Entry = { title: string; when?: string; place?: string; text?: string; lines: string[] };
export type ContactItem = { kind: "phone" | "email" | "place" | "link"; text: string };
export type CareerContent = { name: string; headline: string; contacts: ContactItem[]; about: string; skills: string[]; licences: string[]; languages: string[];
  education: Entry[]; projects: Entry[]; work: Entry[]; volunteering: Entry[]; referees: Entry[] };
export type LetterContent = { date: string; to: string[]; subject: string; paragraphs: string[]; name: string };
const UNITS_SHOWN = 4;

const year = (d: string | null) => (d ? d.slice(0, 4) : "");
/** "Certificate III in Carpentry" reads "Carpentry student" under a name. */
export const shortCourse = (name: string) => name.replace(/^(?:certificate\s+[ivx\d]+|(?:advanced |graduate )?diploma|graduate certificate|bachelor|master)\s+(?:in|of)\s+/i, "");
const bullets = (t: string | undefined) => (t ?? "").split("\n").map((x) => x.replace(/^[-•*\s]+/, "").trim()).filter(Boolean);

export function careerContent(p: CareerProfile, s: SkylineFacts): CareerContent {
  const c = contactLines(p, s), courses = shownCourses(p, s), course = courses[0];
  const own = p.linkedin?.headline?.split("|")[0]?.trim() ?? "";
  const range = (from?: string, to?: string) => [from, to].filter(Boolean).join(" to ");
  return {
    name: c.name,
    // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
    headline: course ? `${shortCourse(course.name)} ${course.status === "completed" ? "graduate" : "student"}` : own,
    contacts: ([["phone", c.mobile], ["email", c.email], ["place", c.suburb], ["link", c.linkedin.replace(/^https?:\/\/(?:www\.)?/i, "")]] as const).filter(([, t]) => t).map(([kind, text]) => ({ kind, text })),
    about: p.about?.text?.trim() ?? "",
    skills: (p.skills ?? []).map((x) => x.name.trim()).filter(Boolean),
    licences: (p.licences ?? []).filter((l) => l.name).map((l) => (l.detail ? `${l.name} (${l.detail})` : l.name)),
    languages: (p.languages ?? []).filter((l) => l.name).map((l) => (l.level ? `${l.name} (${l.level})` : l.name)),
    education: [
      // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
      ...courses.map((k) => ({ title: `${k.name} (${k.status === "completed" ? "completed" : "in progress"})`, when: k.status === "completed" ? year(k.end) : k.start ? `${year(k.start)} to now` : "", place: brandText("Skyline Institute of Technology, Melbourne"),
        lines: [...k.finishedUnits.slice(0, UNITS_SHOWN).map((u) => `Finished: ${u.name}`), ...(k.finishedUnits.length > UNITS_SHOWN ? [`Finished: ${k.finishedUnits.length - UNITS_SHOWN} more units`] : [])] })),
      ...(p.education ?? []).filter((e) => e.title).map((e) => ({ title: e.title, when: e.years, place: e.place, text: e.note, lines: [] })),
    ],
    projects: (p.projects ?? []).filter((x) => x.title).map((x) => ({ title: x.title, lines: bullets(x.detail) })),
    work: (p.work ?? []).filter((w) => w.role).map((w) => ({ title: w.role, when: range(w.from, w.to), place: [w.employer, w.place].filter(Boolean).join(", "), lines: bullets(w.duties) })),
    volunteering: (p.volunteering ?? []).filter((v) => v.role).map((v) => ({ title: v.role, when: range(v.from, v.to), place: v.organisation, lines: bullets(v.detail) })),
    referees: p.referees?.onRequest !== false || !(p.referees?.people ?? []).length ? [{ title: "", text: "Available on request", lines: [] }]
      : (p.referees?.people ?? []).filter((r) => r.name).map((r) => ({ title: r.name, place: [r.role, r.company].filter(Boolean).join(", "), text: [r.phone, r.email].filter(Boolean).join(", "), lines: [] })),
  };
}

export const letterContent = (l: CareerLetter, c: CareerContent): LetterContent => ({ date: l.date, to: ["Hiring Manager", l.employer].filter(Boolean), subject: l.job, name: c.name,
  paragraphs: l.text.split(/\n{2,}/).map((x) => x.trim()).filter(Boolean) });
