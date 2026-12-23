// CAREER-WRITER (owner 2026-12-23: "create full resume, Linkedin profile from here no manual thinking at all only approval"):
// writes a student's resume text (about me, skills, course projects, work duties) and LinkedIn text with AI. The caller's own sign-in reads
// what may be sent (public.career_ai_context: courses and the profile without contact details, referees or private identity data; at most
// 20 a day). CAREER-QUESTIONS (owner 2026-12-23: "ask question properly and have ai generated questions"): action "questions" asks the model
// for short questions with answers to tap; "write" takes the student's answers too. Nothing is saved here: the student approves each part on screen and the page saves it with career_profile_save.
import { createClient } from "https://esm.sh/@supabase/supabase-js@2";
import {
  CAREER_SCHEMA, QUESTIONS_SCHEMA, careerPrompt, cleanAnswers, defaultQuestions, normaliseDraft, normaliseQuestions, questionsPrompt,
  type CareerAiContext, type CareerAnswer,
} from "../_shared/career-writer.ts";

const SUPABASE_URL = Deno.env.get("SUPABASE_URL") ?? "";
const ANON = Deno.env.get("SUPABASE_ANON_KEY") ?? "";
const OPENAI_KEY = Deno.env.get("OPENAI_API_KEY") ?? "";
// rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
const MODEL = (Deno.env.get("EF_CAREER_MODEL") ?? "").trim() || "gpt-4.1-mini";
const OPENAI_URL = "https://api.openai.com/v1/responses";
const headers = { "content-type": "application/json", "access-control-allow-origin": "*", "access-control-allow-headers": "authorization, x-client-info, apikey, content-type" };
// rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers });

async function ask(input: string, name: string, schema: unknown): Promise<unknown> {
  const res = await fetch(OPENAI_URL, {
    method: "POST", headers: { authorization: `Bearer ${OPENAI_KEY}`, "content-type": "application/json" },
    body: JSON.stringify({ model: MODEL, input, text: { format: { type: "json_schema", name, strict: true, schema } } }),
  });
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (!res.ok) throw new Error(`model ${res.status}`);
  const body = await res.json() as { output_text?: string; output?: Array<{ content?: Array<{ type?: string; text?: string }> }> };
  const text = body.output_text ?? body.output?.flatMap((o) => o.content ?? []).find((c) => c.type === "output_text")?.text ?? "";
  try { return JSON.parse(text); } catch { return null; }
}
const write = async (ctx: CareerAiContext, answers: CareerAnswer[], retry: boolean) =>
  normaliseDraft(await ask(careerPrompt(ctx, answers) + (retry ? "\nYour previous answer was incomplete: include about, skills and a LinkedIn headline." : ""), "career_text", CAREER_SCHEMA), ctx);

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers });
  // rule-policy: technical career-writer 2026-12-23 owner (CAREER-WRITER): career builder writing, resume and LinkedIn steps and display; no configurable value.
  if (req.method !== "POST") return reply({ error: "Method not allowed" }, 405);
  let input: { action?: string; answers?: unknown };
  try { input = await req.json(); } catch { return reply({ error: "Bad request" }, 400); }
  if (input.action !== "write" && input.action !== "questions") return reply({ error: "Bad request" }, 400);
  if (!OPENAI_KEY) return reply({ error: "Skyline's writer is not set up yet. Ask SLIT staff." }, 503);
  const caller = createClient(SUPABASE_URL, ANON, { global: { headers: { authorization: req.headers.get("authorization") ?? "" } }, auth: { persistSession: false } });
  const { data, error } = await caller.rpc("career_ai_context");
  if (error) {
    if (error.code === "42501") return reply({ error: "The career builder is for students." }, 403);
    if (error.code === "54000") return reply({ error: error.message }, 429);
    return reply({ error: "Your details could not be read. Please try again." }, 500);
  }
  const ctx = data as CareerAiContext;
  const usesLeft = (data as { usesLeft?: number }).usesLeft ?? null;
  if (input.action === "questions") {
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): when the model cannot ask, the student gets the standard questions; no configurable value.
    let questions = null;
    try { questions = normaliseQuestions(await ask(questionsPrompt(ctx), "career_questions", QUESTIONS_SCHEMA)); } catch { questions = null; }
    // rule-policy: technical career-questions 2026-12-23 owner (CAREER-QUESTIONS): career builder questions, resume and LinkedIn steps and display; no configurable value.
    return reply({ questions: questions ?? defaultQuestions(ctx.courses[0]?.name ?? "course"), usesLeft });
  }
  const answers = cleanAnswers(input.answers);
  try {
    const draft = (await write(ctx, answers, false)) ?? (await write(ctx, answers, true));
    if (!draft) return reply({ error: "Skyline could not write it this time. Please try again." }, 502);
    return reply({ draft, usesLeft });
  } catch {
    return reply({ error: "Skyline could not write it this time. Please try again." }, 502);
  }
});
