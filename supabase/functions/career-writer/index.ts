// CAREER-WRITER (owner 2026-12-23: "create full resume, Linkedin profile from here no manual thinking at all only approval"):
// writes a student's resume text (about me, skills, course projects, work duties) and LinkedIn text with AI. The caller's own sign-in reads
// what may be sent (public.career_ai_context: courses and the profile without contact details, referees or private identity data; at most
// 20 a day). CAREER-QUESTIONS (owner 2026-12-23: "ask question properly and have ai generated questions"): action "questions" asks the model
// for short questions with answers to tap; "write" takes the student's answers too. Nothing is saved here: the student approves each part on screen and the page saves it with career_profile_save.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  CAREER_RULES, CAREER_SCHEMA, QUESTIONS_SCHEMA, careerPrompt, cleanAnswers, defaultQuestions, normaliseDraft, normaliseQuestions, questionsPrompt,
  type CareerAiContext, type CareerAnswer,
} from "../_shared/career-writer.ts";
import { scrub, scrubAnswers, scrubContext, truthfulDraft } from "../_shared/career-truth.ts";
import {
  CHOICES_RULES, CHOICES_SCHEMA, IMPROVE_KINDS, IMPROVE_RULES, IMPROVE_SCHEMA, TEXT_MAX, VERIFY_RULES, VERIFY_SCHEMA,
  applyVerdict, checkImproved, cleanChoices, improvable, improveInput, verifyInput,
} from "../_shared/career-improve.ts";
import { rtoEnv } from "../_shared/per-rto.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const OPENAI_KEY = () => rtoEnv("OPENAI_API_KEY") ?? "";
// rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
const MODEL = (rtoEnv("EF_CAREER_MODEL") ?? "").trim() || "gpt-4.1-mini";
const OPENAI_URL = "https://api.openai.com/v1/responses";
const headers = { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, x-client-info, apikey, content-type" };
// rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

// CAREER-GUIDED: the fixed instructions travel apart from the student's words, and OpenAI is asked not to keep the request.
async function ask(instructions: string, input: string, name: string, schema: unknown): Promise<unknown> {
  const res = await fetch(OPENAI_URL, {
    method: "POST", headers: { authorization: `Bearer ${OPENAI_KEY()}`, "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, store: false, instructions, input, text: { format: { type: "json_schema", name, strict: true, schema } } }),
  });
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (!res.ok) throw new Error(`model ${res.status}`);
  const body = await res.json() as { output_text?: string; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  const text = body.output_text ?? body.output?.flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text ?? "";
  try { return JSON.parse(text); } catch { return null; }
}
const write = async (ctx: CareerAiContext, answers: CareerAnswer[], retry: boolean) =>
  normaliseDraft(await ask(CAREER_RULES + (retry ? "\nYour previous answer was incomplete: include about, skills and a LinkedIn headline, using only the student's words." : ""), careerPrompt(ctx, answers), "career_text", CAREER_SCHEMA), ctx);

Deno.serve(forTenant(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  let input: { action?: string; answers?: unknown; kind?: string; text?: string };
  try { input = await req.json(); } catch { return reply({ error: "Bad request" }, 400); }
  // CAREER-GUIDED step 2: "improve" (one typed answer) and "choices" (tap choices for the course). "questions" stays for screens opened before the release.
  const kind = String(input.kind ?? ""), typed = String(input.text ?? "").trim();
  if (!["write", "questions", "improve", "choices"].includes(input.action ?? "") || (input.action === "improve" && (!Object.hasOwn(IMPROVE_KINDS, kind) || !typed || typed.length > TEXT_MAX))) return reply({ error: "Bad request" }, 400);
  if (!OPENAI_KEY()) return reply({ error: "Skyline's writer is not set up yet. Ask SLIT staff." }, 503);
  const caller = createClient(SUPABASE_URL, ANON, { global: { headers: { authorization: req.headers.get("authorization") ?? "" } }, auth: { persistSession: false } });
  const { data, error } = await caller.rpc("career_ai_context");
  if (error) {
    if (error.code === "42501") return reply({ error: "The career builder is for students." }, 403);
    // CAREER-GUIDED: the student has not said yes to AI help (or said no): nothing is sent.
    // rule-policy: security career-guided 2026-12-23 owner (CAREER-GUIDED): no AI use without the student's own yes; no configurable value.
    if (error.code === "55000") return reply({ error: "Skyline needs your yes before it uses AI.", code: "permission" }, 403);
    if (error.code === "54000") return reply({ error: error.message }, 429);
    return reply({ error: "Your details could not be read. Please try again." }, 500);
  }
  // CAREER-GUIDED: typed text loses emails, phone numbers, addresses and the student's name before anything is sent; the names stay here.
  const { names = [], ...saved } = data as CareerAiContext & { names?: string[] };
  const ctx = scrubContext(saved, names);
  const usesLeft = (data as { usesLeft?: number }).usesLeft ?? null;
  if (input.action === "choices") {
    let choices = null;
    try { if (ctx.courses[0]) choices = cleanChoices(await ask(CHOICES_RULES, JSON.stringify({ course: `${ctx.courses[0].code} ${ctx.courses[0].name}` }), "career_choices", CHOICES_SCHEMA)); } catch { choices = null; }
    return reply({ choices, usesLeft }); // null: the screen keeps the standard choices for the course
  }
  if (input.action === "improve") {
    const text = scrub(typed, names);
    if (!improvable(text)) return reply({ error: "Write a few words about what you did first." }, 422);
    try {
      let out = checkImproved(text, kind, await ask(IMPROVE_RULES, improveInput(kind, text), "career_improve", IMPROVE_SCHEMA));
      if (out?.translated && out.lines.length) out = applyVerdict(out, await ask(VERIFY_RULES, verifyInput(text, out.lines), "career_verify", VERIFY_SCHEMA));
      if (!out) return reply({ error: "AI could not help this time. Your own words are kept." }, 502);
      return reply({ ...out, usesLeft });
    } catch { return reply({ error: "AI could not help this time. Your own words are kept." }, 502); }
  }
  if (input.action === "questions") {
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): when the model cannot ask, the student gets the standard questions; no configurable value.
    let questions = null;
    try { questions = normaliseQuestions(await ask("Follow the instructions in the message. Return JSON.", questionsPrompt(ctx), "career_questions", QUESTIONS_SCHEMA)); } catch { questions = null; }
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
    return reply({ questions: questions ?? defaultQuestions(ctx.courses[0]?.name ?? "course"), usesLeft });
  }
  const answers = scrubAnswers(cleanAnswers(input.answers), names);
  try {
    const draft = (await write(ctx, answers, false)) ?? (await write(ctx, answers, true));
    if (!draft) return reply({ error: "Skyline could not write it this time. Please try again." }, 502);
    // CAREER-GUIDED: every line the student's answers or profile do not support is taken out here.
    return reply({ ...truthfulDraft(draft, ctx, answers, saved.profile), usesLeft });
  } catch {
    return reply({ error: "Skyline could not write it this time. Please try again." }, 502);
  }
}));
