// CAREER-BUILDER: the pure helpers the resume PDF and the screens share (no database client, so the offline tests can import them).
import type { CareerDraft, CareerProfile, DraftPart, SkylineFacts } from "./careerProfile";

/** The contact lines printed on a resume: the student's own edit, else Skyline's, minus any they hid. */
export function contactLines(profile: CareerProfile, skyline: SkylineFacts) {
  const c = profile.contact ?? {};
  const pick = (own: string | undefined, sky: string) => (own ?? "").trim() || sky;
  return {
    name: pick(c.name, skyline.contact.name),
    email: c.hideEmail ? "" : pick(c.email, skyline.contact.email),
    mobile: c.hideMobile ? "" : pick(c.mobile, skyline.contact.mobile),
    suburb: c.hideSuburb ? "" : pick(c.suburb, skyline.contact.suburb),
    linkedin: (c.linkedin ?? "").trim(),
  };
}

/** The SLIT courses shown on the resume: the student may hide one; the current one reads "in progress". */
export const shownCourses = (profile: CareerProfile, skyline: SkylineFacts) => skyline.courses.filter((c) => !(profile.hiddenCourses ?? []).includes(c.enrolmentId));

/** The profile with the approved parts of a draft put in: approved text is the student's own (no example marks). */
export function applyDraft(p: CareerProfile, d: CareerDraft, approved: DraftPart[]): CareerProfile {
  const next: CareerProfile = structuredClone(p);
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("about") && d.about) next.about = { text: d.about };
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("skills") && d.skills.length) next.skills = d.skills.map((name) => ({ name }));
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("projects") && d.projects.length) next.projects = d.projects.map((x) => ({ title: x.title, detail: x.detail }));
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("work")) {
    next.work = (next.work ?? []).map((w, i) => {
      const found = d.work.find((x) => x.index === i);
      if (!found) return w;
      const { example: _drop, ...rest } = w; void _drop;
      return { ...rest, duties: found.duties };
    });
  }
  // CAREER-QUESTIONS: jobs, licences and languages from the answers are added after the student's own (at most 30 in a list).
  // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("newWork") && d.newWork?.length) next.work = [...(next.work ?? []), ...d.newWork.filter((w) => w.role.trim()).map((w) => ({ ...w, kind: w.kind || undefined }))].slice(0, 30);
  // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("licences") && d.licences?.length) next.licences = [...(next.licences ?? []), ...d.licences].slice(0, 30);
  // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("languages") && d.languages?.length) next.languages = [...(next.languages ?? []), ...d.languages].slice(0, 30);
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (approved.includes("linkedin")) next.linkedin = { headline: d.linkedin.headline, about: d.linkedin.about, skills: d.linkedin.skills };
  return next;
}
