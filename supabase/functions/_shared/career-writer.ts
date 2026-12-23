// CAREER-WRITER (owner 2026-12-23: "no manual thinking at all only approval"): what the AI is asked to write for a student's resume and
// LinkedIn, and the check on its answer. Runtime-neutral (the career-writer function and the offline tests import it).
// The AI is only ever sent courses, finished unit names and the career profile without contact details, referees or private identity data
// (public.career_ai_context decides that); the student approves every part before it is saved.

export type CareerAiContext = {
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  courses: { code: string; name: string; status: "in_progress" | "completed"; trade?: boolean; finishedUnits: string[] }[];
  profile: {
    about?: { text?: string }; skills?: { name: string }[]; education?: { title: string; place?: string; years?: string }[];
    projects?: { title: string; detail?: string }[]; work?: { role: string; employer?: string; place?: string; from?: string; to?: string; kind?: string; duties?: string }[];
    licences?: { name: string; detail?: string }[]; volunteering?: { role: string; organisation?: string; detail?: string }[]; languages?: { name: string; level?: string }[];
  };
};
export type CareerDraft = {
  about: string;
  skills: string[];
  projects: { title: string; detail: string }[];
  work: { index: number; duties: string }[];
  linkedin: { headline: string; about: string; skills: string[] };
};

export const CAREER_SCHEMA = {
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  type: "object", additionalProperties: false, required: ["about", "skills", "projects", "work", "linkedin"],
  properties: {
    about: { type: "string" },
    skills: { type: "array", items: { type: "string" } },
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    projects: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "detail"], properties: { title: { type: "string" }, detail: { type: "string" } } } },
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    work: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "duties"], properties: { index: { type: "integer" }, duties: { type: "string" } } } },
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    linkedin: { type: "object", additionalProperties: false, required: ["headline", "about", "skills"],
      properties: { headline: { type: "string" }, about: { type: "string" }, skills: { type: "array", items: { type: "string" } } } },
  },
};

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+\n/g, "\n").trim().slice(0, n);

/** The instructions the model gets: honest, plain Australian English, nothing invented. */
export function careerPrompt(ctx: CareerAiContext): string {
  const work = (ctx.profile.work ?? []).map((w, i) => `${i}: ${[w.role, w.employer, w.place, w.kind, [w.from, w.to].filter(Boolean).join(" to ")].filter(Boolean).join(", ")}${w.duties ? ` | notes: ${w.duties}` : ""}`);
  return [
    "You write resume and LinkedIn text for a vocational student at Skyline Institute of Technology (SLIT), an Australian RTO.",
    "Write in plain Australian English (e.g. 'organised', 'licence'), short sentences, first person without 'I' at the start of every line, suitable for an entry-level job application in Australia.",
    "Be honest: use ONLY the facts below. Never invent employers, dates, qualifications, licences, numbers or achievements. Courses in progress are 'currently studying'.",
    "Never write a name, email, phone, address, age, date of birth, nationality, visa or gender.",
    "",
    "SLIT courses:",
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    ...ctx.courses.map((c) => `- ${c.code} ${c.name} (${c.status === "completed" ? "completed" : "in progress"})${c.finishedUnits.length ? `; finished units: ${c.finishedUnits.slice(0, 40).join("; ")}` : ""}`),
    ...(ctx.courses.length ? [] : ["- none yet"]),
    "",
    "What the student has entered (may be empty or rough notes; improve the wording, keep the facts):",
    `About: ${ctx.profile.about?.text ?? "(empty)"}`,
    `Skills: ${(ctx.profile.skills ?? []).map((s) => s.name).join("; ") || "(empty)"}`,
    `Other education: ${(ctx.profile.education ?? []).map((e) => [e.title, e.place, e.years].filter(Boolean).join(", ")).join("; ") || "(none)"}`,
    `Course projects: ${(ctx.profile.projects ?? []).map((p) => `${p.title}${p.detail ? `: ${p.detail}` : ""}`).join("; ") || "(none)"}`,
    `Work (index: details): ${work.join(" || ") || "(none)"}`,
    `Licences: ${(ctx.profile.licences ?? []).map((l) => [l.name, l.detail].filter(Boolean).join(" ")).join("; ") || "(none)"}`,
    `Volunteering: ${(ctx.profile.volunteering ?? []).map((v) => [v.role, v.organisation, v.detail].filter(Boolean).join(", ")).join("; ") || "(none)"}`,
    `Languages: ${(ctx.profile.languages ?? []).map((l) => [l.name, l.level].filter(Boolean).join(" ")).join("; ") || "(none)"}`,
    "",
    "Return JSON:",
    "- about: a 40 to 60 word professional summary for the resume;",
    "- skills: 6 to 10 short skills (2 to 6 words each) supported by the finished units, the course and the student's own entries;",
    "- projects: 1 to 3 course projects; keep the student's own projects (improved wording) or describe practical tasks from the finished units (title up to 8 words, detail 1 to 2 sentences);",
    "- work: for each work entry listed above, its index and 2 to 4 duties, one per line, each starting with a past-tense verb; an empty array when there is no work;",
    "- linkedin: headline up to 120 characters (e.g. 'Carpentry student at SLIT | Site safety | Hand and power tools'), about of 80 to 150 words in first person, and 5 to 10 skills.",
  ].join("\n");
}

/** Cleans the model's answer: lengths, list sizes, work indexes that exist. Returns null when it is unusable. */
export function normaliseDraft(raw: unknown, ctx: CareerAiContext): CareerDraft | null {
  if (!raw || typeof raw !== "object") return null;
  const r = raw as Record<string, unknown>;
  const list = (v: unknown, n: number, len: number) => (Array.isArray(v) ? v : []).map((x) => clip(x, len)).filter(Boolean).filter((x, i, a) => a.indexOf(x) === i).slice(0, n);
  const about = clip(r.about, 1200);
  const skills = list(r.skills, 10, 80);
  const projects = (Array.isArray(r.projects) ? r.projects : []).map((p) => ({ title: clip((p as Record<string, unknown>)?.title, 120), detail: clip((p as Record<string, unknown>)?.detail, 600) }))
    .filter((p) => p.title).slice(0, 3);
  const jobs = (ctx.profile.work ?? []).length;
  const work = (Array.isArray(r.work) ? r.work : []).map((w) => ({ index: Number((w as Record<string, unknown>)?.index), duties: clip((w as Record<string, unknown>)?.duties, 1200) }))
    .filter((w) => Number.isInteger(w.index) && w.index >= 0 && w.index < jobs && w.duties)
    .filter((w, i, a) => a.findIndex((x) => x.index === w.index) === i);
  const li = (r.linkedin ?? {}) as Record<string, unknown>;
  const linkedin = { headline: clip(li.headline, 220), about: clip(li.about, 2000), skills: list(li.skills, 10, 80) };
  if (!about || !skills.length || !linkedin.headline) return null;
  return { about, skills, projects, work, linkedin };
}
