import { useState, type ReactNode } from "react";

/**
 * WIZARD-FRAMEWORK (owner 2026-12-26: "Dedicated wizard framework"): one shared step-by-step frame: a progress line, Back and Continue,
 * a step that cannot be left until it is complete (with what is missing shown), and answers saved on this device as they are typed so
 * a wizard can be closed and resumed. The server still checks everything when the wizard finishes.
 */
export interface WizardStep { id: string; title: string; /** What is still needed on this step (empty = complete). */ needs?: string; body: ReactNode }

export default function Wizard({ steps, finishLabel, busy, onFinish, onCancel, error, notice, testId }: {
  steps: WizardStep[]; finishLabel: string; busy?: boolean; onFinish: () => void; onCancel: () => void; error?: string; notice?: ReactNode; testId?: string;
}) {
  const [at, setAt] = useState(0);
  const step = steps[Math.min(at, steps.length - 1)];
  const last = at >= steps.length - 1;
  const blocked = steps.slice(0, at + 1).find((s) => s.needs);
  const btn = "rounded-lg px-4 py-2 text-sm font-semibold disabled:cursor-not-allowed disabled:opacity-50";
  return <div className="flex h-full flex-col gap-4" data-testid={testId}>
    <ol className="flex flex-wrap items-center gap-x-2 gap-y-1 text-xs" aria-label="Steps">{steps.map((s, i) => <li key={s.id} className="flex items-center gap-2">
      <button type="button" disabled={i > at} onClick={() => setAt(i)} aria-current={i === at ? "step" : undefined} data-testid={`wizard-step-${s.id}`}
        className={`flex items-center gap-1.5 rounded-full px-2.5 py-1 ${i === at ? "bg-primary-600 font-semibold text-white" : i < at ? "bg-primary-50 text-primary-800 hover:bg-primary-100" : "bg-background-100 text-foreground-500"}`}>
        <span className={`flex h-4 w-4 items-center justify-center rounded-full text-[10px] ${i < at ? "bg-primary-600 text-white" : i === at ? "bg-white text-primary-700" : "bg-background-300 text-foreground-600"}`}>{i < at ? "✓" : i + 1}</span>{s.title}</button>
      {i < steps.length - 1 ? <span className="text-foreground-300" aria-hidden="true">›</span> : null}</li>)}</ol>
    {notice}
    {error ? <p role="alert" className="rounded-md border border-amber-300 bg-amber-50 p-2 text-sm text-amber-900" data-testid="wizard-error">{error}</p> : null}
    <div className="min-h-0 flex-1 space-y-3 overflow-y-auto pb-2">{step.body}</div>
    <div className="flex flex-wrap items-center gap-2 border-t border-background-200 pt-3">
      <button type="button" className={`${btn} border border-background-300 bg-white text-foreground-800`} onClick={onCancel} disabled={busy}>Close (your answers are kept)</button>
      <span className="flex-1 text-right text-xs text-amber-800" data-testid="wizard-needs">{step.needs ?? ""}</span>
      {at > 0 ? <button type="button" className={`${btn} border border-background-300 bg-white text-foreground-800`} onClick={() => setAt(at - 1)} disabled={busy} data-testid="wizard-back">Back</button> : null}
      {last ? <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={busy || Boolean(blocked)} title={blocked ? blocked.needs : undefined} onClick={onFinish} data-testid="wizard-finish">{busy ? "Working…" : finishLabel}</button>
        : <button type="button" className={`${btn} bg-primary-600 text-white hover:bg-primary-700`} disabled={Boolean(step.needs)} title={step.needs} onClick={() => setAt(at + 1)} data-testid="wizard-next">Continue</button>}
    </div>
  </div>;
}
