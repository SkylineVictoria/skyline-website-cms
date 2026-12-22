/**
 * QI-SURVEYS: the learner / employer survey a link opens (/survey/:token), answered without signing in. Ratings only (1 to 4) and two
 * optional comments; once answered, the link shows a thank-you.
 */
import { useEffect, useState } from "react";
import { useParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { QUESTIONS, SCALE, type SurveyKind } from "@/lib/qiSurvey";

// rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): comment length matches the database check (1000); no configurable value.
const COMMENT_MAX = 1000;

export default function QiSurveyPage() {
  const { token = "" } = useParams();
  const [info, setInfo] = useState<{ kind: SurveyKind; year: number; answered: boolean; provider: string; closed?: boolean } | null | undefined>(undefined);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [best, setBest] = useState("");
  const [improve, setImprove] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const [done, setDone] = useState(false);
  useEffect(() => { void supabase.rpc("qi_survey_get", { p_token: token }).then(({ data }) => setInfo((data as typeof info) ?? null)); }, [token]);

  if (info === undefined) return <main className="mx-auto max-w-2xl p-6 text-sm text-foreground-500">Loading…</main>;
  if (!info) return <main className="mx-auto max-w-2xl p-6"><p className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-700">This survey link is not valid.</p></main>;
  // PUBLIC-FUNCTION-HARDENING (owner 2026-12-22): a link works until the survey closes (30 June of the next year).
  if (info.closed && !info.answered && !done) return <main className="mx-auto max-w-2xl p-6"><p className="rounded-lg border border-background-300 bg-background-50 p-4 text-sm text-foreground-700" data-testid="qi-survey-closed">This survey has closed. Thank you.</p></main>;
  if (info.answered || done) return <main className="mx-auto max-w-2xl p-6"><p className="rounded-lg border border-emerald-200 bg-emerald-50 p-4 text-sm text-emerald-800" data-testid="qi-survey-done">Thank you. Your answers have been received.</p></main>;
  const qs = QUESTIONS[info.kind];
  const missing = qs.filter((q) => !answers[q.key]).length;
  const submit = async () => {
    setBusy(true); setError("");
    const body: Record<string, number | string> = { ...answers };
    if (best.trim()) body.best = best.trim();
    if (improve.trim()) body.improve = improve.trim();
    const { error: e } = await supabase.rpc("qi_survey_submit", { p_token: token, p_answers: body });
    setBusy(false);
    if (e) setError(e.message); else setDone(true);
  };
  return <main className="mx-auto max-w-2xl space-y-4 p-6" data-testid="qi-survey">
    <header>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">{info.kind === "learner" ? "Learner survey" : "Employer survey"} {info.year}</h1>
      {/* // rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): display / design data; no configurable value. */}
      <p className="text-sm text-foreground-600">{info.provider}. Tap one answer for each statement. It takes about two minutes and is anonymous in the results.</p>
    </header>
    <ol className="space-y-3">{qs.map((q, n) => <li key={q.key} className="rounded-xl border border-background-200 bg-white p-3">
      <p className="text-sm font-semibold text-foreground-900">{n + 1}. {q.text}</p>
      <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-4">{SCALE.map((label, i) => <button key={label} type="button" data-testid={`qi-${q.key}-${i + 1}`}
        className={`rounded-lg border px-2 py-2 text-xs font-semibold ${answers[q.key] === i + 1 ? "border-primary-600 bg-primary-600 text-white" : "border-background-300 bg-white text-foreground-800 hover:bg-background-100"}`}
        onClick={() => setAnswers((a) => ({ ...a, [q.key]: i + 1 }))}>{label}</button>)}</div>
    </li>)}</ol>
    <label className="block text-sm font-semibold text-foreground-800">What was best? (optional)
      {/* // rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): display / design data; no configurable value. */}
      <textarea rows={2} maxLength={COMMENT_MAX} className="mt-1 block w-full rounded-lg border border-background-300 px-3 py-2 text-sm font-normal" value={best} onChange={(e) => setBest(e.target.value)} />
    </label>
    <label className="block text-sm font-semibold text-foreground-800">What could be better? (optional)
      {/* // rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): display / design data; no configurable value. */}
      <textarea rows={2} maxLength={COMMENT_MAX} className="mt-1 block w-full rounded-lg border border-background-300 px-3 py-2 text-sm font-normal" value={improve} onChange={(e) => setImprove(e.target.value)} />
    </label>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    <button type="button" data-testid="qi-survey-submit" disabled={busy || missing > 0} title={missing ? `Answer ${missing} more` : undefined} onClick={() => void submit()}
      className="w-full rounded-lg bg-primary-600 px-4 py-3 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50">{busy ? "Sending…" : missing ? `Answer ${missing} more to send` : "Send my answers"}</button>
  </main>;
}
