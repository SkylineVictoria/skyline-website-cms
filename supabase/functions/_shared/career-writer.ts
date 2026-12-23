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
export type CareerNewJob = { role: string; employer: string; place: string; from: string; to: string; kind: "" | "full_time" | "part_time" | "casual" | "overseas"; duties: string };
export type CareerDraft = {
  about: string;
  skills: string[];
  projects: { title: string; detail: string }[];
  work: { index: number; duties: string }[];
  // CAREER-QUESTIONS: jobs, licences and languages the student named in the answers (not already in the profile).
  newWork: CareerNewJob[];
  licences: { name: string; detail: string }[];
  languages: { name: string; level: string }[];
  linkedin: { headline: string; about: string; skills: string[] };
};
/** CAREER-QUESTIONS (owner 2026-12-23: "ask question properly and have ai generated questions"): one question at a time with answers to tap. */
export type CareerQuestion = { id: string; question: string; hint: string; options: string[]; multi: boolean };
export type CareerAnswer = { question: string; answer: string };

export const CAREER_SCHEMA = {
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  type: "object", additionalProperties: false, required: ["about", "skills", "projects", "work", "newWork", "licences", "languages", "linkedin"],
  properties: {
    about: { type: "string" },
    skills: { type: "array", items: { type: "string" } },
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    projects: { type: "array", items: { type: "object", additionalProperties: false, required: ["title", "detail"], properties: { title: { type: "string" }, detail: { type: "string" } } } },
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    work: { type: "array", items: { type: "object", additionalProperties: false, required: ["index", "duties"], properties: { index: { type: "integer" }, duties: { type: "string" } } } },
    newWork: { type: "array", items: { type: "object", additionalProperties: false, required: ["role", "employer", "place", "from", "to", "kind", "duties"],
      properties: { role: { type: "string" }, employer: { type: "string" }, place: { type: "string" }, from: { type: "string" }, to: { type: "string" },
        kind: { type: "string", enum: ["", "full_time", "part_time", "casual", "overseas"] }, duties: { type: "string" } } } },
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
    licences: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "detail"], properties: { name: { type: "string" }, detail: { type: "string" } } } },
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
    languages: { type: "array", items: { type: "object", additionalProperties: false, required: ["name", "level"], properties: { name: { type: "string" }, level: { type: "string" } } } },
    // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
    linkedin: { type: "object", additionalProperties: false, required: ["headline", "about", "skills"],
      properties: { headline: { type: "string" }, about: { type: "string" }, skills: { type: "array", items: { type: "string" } } } },
  },
};

const clip = (s: unknown, n: number) => String(s ?? "").replace(/\s+\n/g, "\n").trim().slice(0, n);

/** The instructions the model gets: honest, plain Australian English, nothing invented. */
export function careerPrompt(ctx: CareerAiContext, answers: CareerAnswer[] = []): string {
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
    "The student's answers to Skyline's questions (their own facts; use them, never exaggerate them):",
    ...(answers.length ? cleanAnswers(answers).map((a) => `- ${a.question} => ${a.answer}`) : ["- (no answers)"]),
    "",
    "Return JSON:",
    "- about: a 40 to 60 word professional summary for the resume;",
    "- skills: 6 to 10 short skills (2 to 6 words each) supported by the finished units, the course and the student's own entries;",
    "- projects: 1 to 3 course projects; keep the student's own projects (improved wording) or describe practical tasks from the finished units (title up to 8 words, detail 1 to 2 sentences);",
    "- work: for each work entry listed above, its index and 2 to 4 duties, one per line, each starting with a past-tense verb; an empty array when there is no work;",
    "- newWork: jobs the student describes in the answers that are NOT already in the work list (role, employer, place, from, to as written, kind: full_time / part_time / casual / overseas or empty, duties: 2 to 4 lines starting with a past-tense verb); empty when none;",
    "- licences: licences, tickets and cards the student says they hold in the answers and that are not listed above (e.g. White Card, Driver licence; detail e.g. 'Class C'); empty when none;",
    "- languages: languages from the answers not listed above, with level Native / Fluent / Good / Basic; empty when none;",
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
  const obj = (x: unknown) => (x && typeof x === "object" ? x as Record<string, unknown> : {});
  const has = (names: (string | undefined)[], n: string) => names.some((x) => (x ?? "").trim().toLowerCase() === n.toLowerCase());
  const kinds = ["full_time", "part_time", "casual", "overseas"];
  const newWork = (Array.isArray(r.newWork) ? r.newWork : []).map(obj).map((w) => ({ role: clip(w.role, 120), employer: clip(w.employer, 120), place: clip(w.place, 120),
    from: clip(w.from, 40), to: clip(w.to, 40), kind: (kinds.includes(String(w.kind)) ? String(w.kind) : "") as CareerNewJob["kind"], duties: clip(w.duties, 1200) }))
    .filter((w) => w.role && !(ctx.profile.work ?? []).some((x) => x.role.trim().toLowerCase() === w.role.toLowerCase() && (x.employer ?? "").trim().toLowerCase() === w.employer.toLowerCase()))
    .slice(0, 3);
  const licences = (Array.isArray(r.licences) ? r.licences : []).map(obj).map((l) => ({ name: clip(l.name, 120), detail: clip(l.detail, 120) }))
    .filter((l, i, a) => l.name && !has((ctx.profile.licences ?? []).map((x) => x.name), l.name) && a.findIndex((x) => x.name.toLowerCase() === l.name.toLowerCase()) === i).slice(0, 6);
  const levels = ["Native", "Fluent", "Good", "Basic"];
  const languages = (Array.isArray(r.languages) ? r.languages : []).map(obj).map((l) => ({ name: clip(l.name, 60), level: levels.includes(String(l.level)) ? String(l.level) : "" }))
    .filter((l, i, a) => l.name && !has((ctx.profile.languages ?? []).map((x) => x.name), l.name) && a.findIndex((x) => x.name.toLowerCase() === l.name.toLowerCase()) === i).slice(0, 5);
  const li = (r.linkedin ?? {}) as Record<string, unknown>;
  const linkedin = { headline: clip(li.headline, 220), about: clip(li.about, 2000), skills: list(li.skills, 10, 80) };
  if (!about || !skills.length || !linkedin.headline) return null;
  return { about, skills, projects, work, newWork, licences, languages, linkedin };
}

// ---------------------------------------------------------------- CAREER-QUESTIONS
/** The answers the page sends: at most 10, short, trimmed; empty answers dropped. */
export function cleanAnswers(raw: unknown): CareerAnswer[] {
  // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): at most 10 answers of 400 characters are sent to the writer; no configurable value.
  return (Array.isArray(raw) ? raw : []).map((a) => ({ question: clip((a as Record<string, unknown>)?.question, 200), answer: clip((a as Record<string, unknown>)?.answer, 400) }))
    .filter((a) => a.question && a.answer).slice(0, 10);
}

export const QUESTIONS_SCHEMA = {
  // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
  type: "object", additionalProperties: false, required: ["questions"],
  properties: {
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
    questions: { type: "array", items: { type: "object", additionalProperties: false, required: ["id", "question", "hint", "options", "multi"],
      properties: { id: { type: "string" }, question: { type: "string" }, hint: { type: "string" }, options: { type: "array", items: { type: "string" } }, multi: { type: "boolean" } } } },
  },
};

/** The instructions for the questions: short, friendly, about the student's own experience, with answers to tap. */
export function questionsPrompt(ctx: CareerAiContext): string {
  return [
    "You help a vocational student at Skyline Institute of Technology (SLIT), an Australian RTO, build an entry-level resume. Many students have little English and little work history.",
    "Write 6 short questions (one idea each, at most 14 words, plain Australian English) that collect the facts a good resume needs and that are NOT already known below:",
    "the job they want, any work they have done (casual, part-time, overseas, family business all count), practical tasks they did in the course, strengths, licences or tickets (e.g. White Card, driver licence, forklift), languages they speak, and when they can work.",
    "Each question: id (a-z word), hint (one short sentence on why it helps, or how to answer), 3 to 6 options the student can tap (short, realistic for THIS course, include a 'None yet' style option where it fits), multi true when several options can be true.",
    "Never ask for a name, email, phone, address, age, date of birth, nationality, visa, gender, religion or health.",
    "",
    "SLIT courses:",
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
    ...ctx.courses.map((c) => `- ${c.code} ${c.name} (${c.status === "completed" ? "completed" : "in progress"})${c.finishedUnits.length ? `; finished units: ${c.finishedUnits.slice(0, 25).join("; ")}` : ""}`),
    ...(ctx.courses.length ? [] : ["- none yet"]),
    `Already known: work ${(ctx.profile.work ?? []).map((w) => w.role).join(", ") || "none"}; licences ${(ctx.profile.licences ?? []).map((l) => l.name).join(", ") || "none"}; languages ${(ctx.profile.languages ?? []).map((l) => l.name).join(", ") || "none"}; skills ${(ctx.profile.skills ?? []).map((s) => s.name).join(", ") || "none"}.`,
  ].join("\n");
}

/** Questions used when the model's answer is unusable: the same facts, worded for any course. */
export function defaultQuestions(course: string): CareerQuestion[] {
  return [
    { id: "goal", question: "What kind of job do you want next?", hint: "Your resume is written for this job.", options: [`A job using my ${course}`, "Apprentice or trainee", "Casual or part-time work", "Any entry-level job"], multi: false },
    { id: "work", question: "Have you worked before? Tell us the job and where.", hint: "Casual, part-time, overseas and family business work all count.", options: ["Not yet", "Hospitality (cafe, restaurant)", "Retail or shop work", "Cleaning or warehouse", "Delivery or driving", "Family business"], multi: true },
    { id: "tasks", question: "What practical tasks did you do in your course?", hint: "Pick what you did or type your own.", options: ["Used hand and power tools", "Followed safety procedures", "Read plans or instructions", "Worked in a team", "Wrote reports or records"], multi: true },
    { id: "strengths", question: "What are you good at?", hint: "Pick up to three.", options: ["Always on time", "Learning quickly", "Working in a team", "Careful with detail", "Talking with customers", "Physical work"], multi: true },
    { id: "licences", question: "Which licences or tickets do you have?", hint: "Only ones you hold now.", options: ["None yet", "White Card", "Driver licence", "Forklift licence", "First aid"], multi: true },
    { id: "languages", question: "Which languages do you speak?", hint: "Employers value more than one language.", options: ["English only", "Hindi", "Punjabi", "Nepali", "Gujarati", "Mandarin"], multi: true },
  ];
}

/** Cleans the model's questions: 3 to 7, short, unique ids and options. Returns null when unusable. */
export function normaliseQuestions(raw: unknown): CareerQuestion[] | null {
  const list = (raw && typeof raw === "object" ? (raw as Record<string, unknown>).questions : null);
  if (!Array.isArray(list)) return null;
  const seen = new Set<string>();
  const out = list.map((q, i) => {
    const r = (q && typeof q === "object" ? q : {}) as Record<string, unknown>;
    let id = String(r.id ?? "").toLowerCase().replace(/[^a-z0-9_]/g, "").slice(0, 30) || `q${i + 1}`;
    if (seen.has(id)) id = `${id}${i + 1}`;
    seen.add(id);
    const options = (Array.isArray(r.options) ? r.options : []).map((o) => clip(o, 80)).filter(Boolean).filter((o, j, a) => a.indexOf(o) === j).slice(0, 6);
    return { id, question: clip(r.question, 200), hint: clip(r.hint, 200), options, multi: r.multi === true };
  }).filter((q) => q.question && !/\b(age|birth|visa|passport|nationality|gender|religion|address|phone|email)\b/i.test(q.question)).slice(0, 7);
  return out.length >= 3 ? out : null;
}
