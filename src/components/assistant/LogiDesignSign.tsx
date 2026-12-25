import { openLogi } from "@/lib/designChat";

// LOGI-DESIGN-PLACES (owner 2026-12-25): the "Design with Logi" sign on every screen where a design is made. It shows only where an Admin
// has Logi design switched on (Business rules); it opens Logi as that screen's designer. With undo, Logi's last change can be taken back.
// rule-policy: technical logi-design-places 2026-12-25 owner (LOGI-DESIGN-PLACES): the sign's look; no configurable value.
export default function LogiDesignSign({ on, text, undo, lastPrompt, testId = "logi-design-sign" }: {
  on: boolean; text?: string; undo?: (() => void) | null; lastPrompt?: string; testId?: string;
}) {
  if (!on) return null;
  return <div className="flex flex-wrap items-center gap-2 rounded-lg border border-purple-300 bg-purple-50/60 px-3 py-1.5 text-sm" data-testid={testId}>
    <span className="inline-flex items-center gap-1 rounded-full bg-purple-700 px-2 py-0.5 text-xs font-semibold text-white"><i className="ri-robot-2-line" aria-hidden="true" />Design with Logi</span>
    <span className="min-w-0 flex-1 text-purple-900">{text ?? "Tell Logi how it should look, or upload a picture of a design you like."}</span>
    {undo ? <button type="button" className="rounded-full border border-purple-300 bg-white px-3 py-1 text-xs font-semibold text-purple-800 hover:bg-purple-100" onClick={undo} data-testid={`${testId}-undo`}>Undo Logi's change</button> : null}
    <button type="button" className="rounded-full bg-purple-700 px-3 py-1 text-xs font-semibold text-white hover:bg-purple-800" onClick={() => openLogi()} data-testid={`${testId}-open`}>Chat in Logi</button>
    {lastPrompt ? <details className="w-full text-xs" data-testid={`${testId}-prompt`}><summary className="cursor-pointer text-purple-900">See the exact text the AI was given</summary>
      <pre className="mt-1 max-h-60 overflow-auto whitespace-pre-wrap rounded border border-background-200 bg-white p-2 text-[11px] leading-snug">{lastPrompt}</pre></details> : null}
  </div>;
}
