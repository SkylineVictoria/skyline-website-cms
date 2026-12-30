import { brandText } from "@/lib/brandText";
import { useState } from "react";
import { careerAiChoice } from "@/lib/careerProfile";

// ---------------------------------------------------------------- CAREER-GUIDED (owner 2026-12-23: "Ask permission once before any AI use")
/** What is sent, what is never sent, yes or no. The answer is remembered. */
export default function PermissionPanel({ onChosen }: { onChosen: (allowed: boolean) => void | Promise<void> }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");
  const choose = async (allowed: boolean) => {
    setBusy(true); setError("");
    try { await careerAiChoice(allowed); await onChosen(allowed); }
    catch (e) { setError(e instanceof Error ? e.message : "Your choice could not be saved."); setBusy(false); }
  };
  return (
    <div className="space-y-4 py-4 text-base text-foreground-800" data-testid="career-permission">
      <div>
        <h3 className="text-2xl font-bold text-foreground-900">Use AI to help with your words?</h3>
        <p className="mt-2 text-foreground-700">You choose. Your resume works without it too.</p>
      </div>
      <dl className="space-y-3 rounded-2xl bg-background-50 p-4">
        <div><dt className="font-semibold text-foreground-900">What we send</dt><dd>{brandText("Your answers, your SLIT course and finished units, and the jobs and skills you saved here.")}</dd></div>
        <div><dt className="font-semibold text-foreground-900">What we never send</dt><dd>Your name, phone, email, address or referees. If you type them in an answer, we take them out first.</dd></div>
        <div><dt className="font-semibold text-foreground-900">What AI can do</dt><dd>Fix the wording. It must not add anything you did not say.</dd></div>
      </dl>
      {error ? <p role="alert" className="text-red-700">{error}</p> : null}
      <button type="button" disabled={busy} onClick={() => void choose(true)} data-testid="career-ai-yes" className="min-h-[52px] w-full rounded-xl bg-primary-600 font-semibold text-white disabled:opacity-50">Yes, help me</button>
      <button type="button" disabled={busy} onClick={() => void choose(false)} data-testid="career-ai-no" className="min-h-[48px] w-full rounded-xl border border-background-300 font-semibold disabled:opacity-50">No thanks</button>
      <p className="text-center text-sm text-foreground-600">You can change this any time in Career builder.</p>
    </div>
  );
}
