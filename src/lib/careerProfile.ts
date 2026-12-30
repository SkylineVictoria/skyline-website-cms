import { brandText } from "./brandText";
import { supabase } from "@/pages/admin/lib/supabase";
import type { CareerAiContext } from "../../supabase/functions/_shared/career-writer";
import { shownCourses } from "./careerLines";
import type { ColourId, DesignId } from "./careerDesigns";
import type { GuideAnswers } from "./careerGuide";

/**
 * CAREER-BUILDER (owner 2026-12-23): the student's career profile, entered once and used by the resume, the cover letter and LinkedIn.
 * Content only: templates (B, C), letters (D) and LinkedIn (E) read it and never change it. Skyline's own details (name, email, mobile,
 * suburb, SLIT courses and finished units) fill it in; editing here never changes the official student record.
 */

export type WorkKind = "full_time" | "part_time" | "casual" | "overseas";
export type CareerContact = { name?: string; email?: string; mobile?: string; suburb?: string; linkedin?: string; hideEmail?: boolean; hideMobile?: boolean; hideSuburb?: boolean };
export type CareerAbout = { text: string; example?: boolean };
export type CareerSkill = { name: string; example?: boolean };
export type CareerEducation = { title: string; place?: string; years?: string; note?: string };
export type CareerProject = { title: string; detail?: string; example?: boolean };
export type CareerWork = { role: string; employer?: string; place?: string; from?: string; to?: string; kind?: WorkKind; duties?: string; example?: boolean };
export type CareerLicence = { name: string; detail?: string };
export type CareerVolunteer = { role: string; organisation?: string; from?: string; to?: string; detail?: string };
export type CareerLanguage = { name: string; level?: string };
export type CareerReferee = { name: string; role?: string; company?: string; phone?: string; email?: string };
export type LetterStart = "job" | "new" | "apprentice" | "ask";
/** `design` only when the letter does not match the resume's design. */
export type CareerLetter = { id: string; job: string; employer: string; start: LetterStart; date: string; text: string; design?: DesignId };
export type CareerProfile = {
  contact?: CareerContact; about?: CareerAbout; skills?: CareerSkill[]; education?: CareerEducation[]; projects?: CareerProject[];
  work?: CareerWork[]; licences?: CareerLicence[]; volunteering?: CareerVolunteer[]; languages?: CareerLanguage[];
  referees?: { onRequest?: boolean; people?: CareerReferee[] }; hiddenCourses?: string[];
  // CAREER-WRITER: the LinkedIn text and the resume design the student picked.
  linkedin?: { headline?: string; about?: string; skills?: string[] }; design?: DesignId;
  // CAREER-GUIDED step 3: the design's colour (none: the design's own) and the student's cover letters.
  colour?: ColourId; letters?: CareerLetter[];
};
// rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
export type SkylineCourse = { enrolmentId: string; code: string; name: string; status: "in_progress" | "completed"; start: string | null; end: string | null;
  trade: boolean; unitsTotal: number; finishedUnits: { code: string; name: string }[] };
export type SkylineFacts = { contact: { name: string; email: string; mobile: string; suburb: string }; courses: SkylineCourse[] };
export type CareerMine = { profile: CareerProfile; updatedAt: string | null; skyline: SkylineFacts; readOnly: boolean; switchView?: boolean;
  // CAREER-GUIDED: the student's own answer about AI help (null: not asked yet).
  aiHelp?: boolean | null;
  // CAREER-GUIDED step 2: the answers to the resume questions, kept after every answer.
  answers?: GuideAnswers };

export async function careerMine(): Promise<CareerMine> {
  // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
  const { data, error } = await supabase.rpc("career_profile_mine");
  if (error) throw new Error(error.message);
  return data as CareerMine;
}
export async function careerSave(profile: CareerProfile): Promise<{ saved: true; updatedAt: string }> {
  const { data, error } = await supabase.rpc("career_profile_save", { p_data: profile });
  if (error) throw new Error(error.message);
  return data as { saved: true; updatedAt: string };
}

/** Changes one part of the profile as it is now, so a change made on another device meanwhile stays. */
export async function careerPatch(change: (p: CareerProfile) => CareerProfile): Promise<void> { await careerSave(change((await careerMine()).profile)); }

export { contactLines, shownCourses } from "./careerLines";
// rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): the latest course decides the template default (trade courses: Site ready; others: Warm start); no configurable value.
export const isTradeStudent = (skyline: SkylineFacts) => skyline.courses[0]?.trade ?? false;

/** Every item still holding example wording the student has not edited: a download waits until these are changed (CAREER-BUILDER). */
export function examplesLeft(p: CareerProfile): string[] {
  const out: string[] = [];
  if (p.about?.example) out.push("About me");
  if ((p.skills ?? []).some((s) => s.example)) out.push("Skills");
  if ((p.projects ?? []).some((s) => s.example)) out.push("Course projects");
  if ((p.work ?? []).some((s) => s.example)) out.push("Work experience");
  return out;
}

// ---- Example wording per SLIT course group (always marked as an example; the student edits it before any download) ----
type Examples = { about: string; skills: string[]; project: { title: string; detail: string }; duty: string };
// rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): example wording per SLIT course group, marked as an example and never downloaded unedited; no configurable value.
const EXAMPLES: Record<string, Examples> = {
  CPC: {
    about: brandText("Building and construction student at SLIT who enjoys hands-on work. I turn up on time, follow site safety rules and take pride in a job done properly. I am looking for a role where I can keep learning on site."),
    skills: ["Reading plans and measuring accurately", "Using hand and power tools safely", "Following site safety procedures", "Working as part of a team", "Keeping a work area clean and organised"],
    project: { title: "Course practical project", detail: "Describe a practical task from your course: what you built, the tools you used and what you learned." },
    duty: "Helped the team on site, kept the work area tidy and followed safety instructions.",
  },
  MSF: {
    about: brandText("Furniture making student at SLIT who likes careful, precise work with timber and machines. I follow instructions, check my measurements and finish jobs neatly. I am looking for a workshop role where I can build my skills."),
    skills: ["Measuring and marking out accurately", "Using workshop machinery safely", "Joining and assembling components", "Applying finishes", "Working to drawings"],
    project: { title: "Workshop project", detail: "Describe a piece you made in your course: the materials, the joints or machines you used and the finish." },
    duty: "Prepared materials, helped with assembly and kept the workshop clean and safe.",
  },
  AUR: {
    about: brandText("Automotive student at SLIT who enjoys finding and fixing faults. I work carefully, follow workshop procedures and like learning about new vehicle systems. I am looking for a workshop role to keep developing my skills."),
    skills: ["Servicing light vehicles", "Using diagnostic and workshop tools", "Following workshop safety procedures", "Explaining work clearly to customers", "Keeping accurate job records"],
    project: { title: "Workshop practical", detail: "Describe a service or repair task from your course: the vehicle system, the tools and what you checked." },
    duty: "Assisted technicians with servicing, kept the workshop tidy and recorded completed jobs.",
  },
  RII: {
    about: brandText("Civil construction student at SLIT interested in how projects are planned and delivered. I am organised, careful with detail and comfortable working with a team on site and in the office."),
    // rule-policy: technical career-builder 2026-12-23 owner (CAREER-BUILDER): career profile steps, words and display; no configurable value.
    skills: ["Reading project plans and specifications", "Planning and scheduling work", "Following site safety and environmental requirements", "Clear written communication", "Working with contractors and teams"],
    project: { title: "Course project", detail: "Describe a project or assessment from your course: the task, your part in it and the result." },
    duty: "Supported the team with planning, records and coordination on site.",
  },
  BSB: {
    about: brandText("Business student at SLIT who is organised, reliable and good with people. I like keeping things running smoothly and learning how teams work well together. I am looking for a role where I can use and grow these skills."),
    skills: ["Planning and organising work", "Clear written and spoken communication", "Using Microsoft Office", "Customer service", "Working in a team"],
    project: { title: "Course project", detail: "Describe a plan, report or case study from your course: what you did and what you learned." },
    duty: "Helped customers, kept records up to date and supported the team with daily tasks.",
  },
  ICT: {
    about: brandText("IT student at SLIT who enjoys solving technical problems and learning new tools. I explain things clearly, work carefully and like helping people get their systems working."),
    skills: ["Troubleshooting computer and network problems", "Setting up and supporting users", "Documenting technical work", "Learning new software quickly", "Working in a team"],
    project: { title: "Course project", detail: "Describe a technical project from your course: the problem, the tools you used and the outcome." },
    duty: "Helped users with technical problems and recorded the fixes.",
  },
};
const GENERAL: Examples = {
  about: brandText("SLIT student who is reliable, keen to learn and works well with others. I turn up on time, follow instructions and take pride in my work. I am looking for a role where I can keep building my skills."),
  skills: ["Reliable and on time", "Working in a team", "Clear communication", "Following instructions and procedures", "Learning new tasks quickly"],
  project: { title: "Course project", detail: "Describe a task or assessment from your course: what you did and what you learned." },
  duty: "Helped the team with daily tasks and followed workplace procedures.",
};
/** The example wording for the student's latest SLIT course (by its training package code), else general wording. */
export function examplesFor(skyline: SkylineFacts): Examples & { course: string } {
  const c = skyline.courses[0];
  const e = (c && EXAMPLES[c.code.slice(0, 3).toUpperCase()]) || GENERAL;
  return { ...e, course: c ? c.name : "your course" };
}

export const WORK_KIND_LABEL: Record<WorkKind, string> = { full_time: "Full time", part_time: "Part time", casual: "Casual", overseas: "Overseas" };

// ---- CAREER-WRITER (owner 2026-12-23: "no manual thinking at all only approval"): Skyline writes the text, the student approves each part ----
export type CareerDraft = { about: string; skills: string[]; projects: { title: string; detail: string }[]; work: { index: number; duties: string }[];
  // CAREER-QUESTIONS: jobs, licences and languages taken from the student's answers.
  newWork?: { role: string; employer: string; place: string; from: string; to: string; kind: "" | WorkKind; duties: string }[];
  licences?: { name: string; detail: string }[]; languages?: { name: string; level: string }[];
  linkedin: { headline: string; about: string; skills: string[] } };
export type DraftPart = "about" | "skills" | "projects" | "work" | "newWork" | "licences" | "languages" | "linkedin";
export type CareerAnswer = { question: string; answer: string; topic?: string };

async function callWriter<T>(body: Record<string, unknown>): Promise<T> {
  const { data, error } = await supabase.functions.invoke("career-writer", { body });
  if (error) {
    let message = "";
    try { message = ((await (error as { context?: Response }).context?.json?.()) as { error?: string } | undefined)?.error ?? ""; } catch { message = ""; }
    throw new Error(message || brandText("Skyline could not write it this time. Please try again."));
  }
  return data as T;
}
/** CAREER-GUIDED step 2: keeps the changed answers (each answer by itself, so two devices never wipe each other's). */
export async function careerAnswersKeep(patch: GuideAnswers): Promise<void> {
  const { error } = await supabase.rpc("career_answers_draft", { p_patch: patch });
  if (error) throw new Error(error.message);
}
/** Tap choices for the student's course (null: the standard choices stay). */
export const careerChoices = () => callWriter<{ choices: { want: string[]; tools: string[] } | null }>({ action: "choices" });
export type ImproveKind = "day" | "course" | "help" | "short";
/** Improve my words: one answer in, checked lines out. Nothing is saved until the student picks "Use this". */
export const careerImprove = (kind: ImproveKind, text: string) => callWriter<{ lines: string[]; translated: boolean; removed: number }>({ action: "improve", kind, text });
/** Asks the career-writer function for the student's resume and LinkedIn text (nothing is saved until the student approves). */
export const careerWrite = (answers: CareerAnswer[] = []) => callWriter<CareerWritten>({ action: "write", answers });
/** CAREER-GUIDED: the written text, how many lines the truth check left out, and the questions answered in a language it cannot read yet. */
export type CareerWritten = { draft: CareerDraft; removed?: number; unread?: string[]; usesLeft: number | null };
/** The student lets Skyline use AI, or not. Remembered; they can change it any time. */
export async function careerAiChoice(allowed: boolean): Promise<void> {
  // rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
  const { error } = await supabase.rpc("career_ai_choice_set", { p_allowed: allowed });
  if (error) throw new Error(error.message);
}
/** Skyline's facts and the saved profile, in the shape the writer uses (for writing without AI, on this device only). */
export const careerContext = (mine: CareerMine): CareerAiContext => ({
  courses: shownCourses(mine.profile, mine.skyline).map((c) => ({ code: c.code, name: c.name, status: c.status, trade: c.trade, finishedUnits: c.finishedUnits.map((u) => u.name) })),
  profile: mine.profile,
});
export { applyDraft } from "./careerLines";
/** The student's choice about AI help: null = ask first. In Switch view an admin never answers for the student. */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): permission before AI; no configurable value.
export const aiChoice = (mine: CareerMine): boolean | null => mine.aiHelp ?? (mine.switchView ? false : null);

// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): the design a student starts with, and what is needed before a download; no configurable value.
export const designIdOf = (mine: CareerMine) => mine.profile.design ?? (isTradeStudent(mine.skyline) ? "site" : "classic");
/** Why nothing can be downloaded yet: a resume needs About me, a skill and no example wording; a letter only no example wording. */
// rule-policy: technical career-guided 2026-12-23 owner (CAREER-GUIDED): truth check, permission and privacy steps and display; no configurable value.
export function blockerOf(mine: CareerMine, doc: "resume" | "letter"): string {
  const left = examplesLeft(mine.profile), p = mine.profile;
  if (left.length) return `Change the example wording first: ${left.join(", ")}.`;
  if (doc === "letter" || (p.about?.text && p.skills?.length)) return "";
  return p.about?.text ? "Add at least one skill first: answer the questions, or add it yourself below." : "Answer the questions first.";
}
