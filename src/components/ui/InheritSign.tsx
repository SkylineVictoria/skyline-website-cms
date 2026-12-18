// INHERIT-SIGNS (owner 2026-12-17: "Need to insert sign which shows its getting inherited", "do all screens, staff only").
// One sign for every date or status passed down master calendar -> batch -> student -> assessment:
// inherited (blue, names its source), changed here (violet), kept (grey: started, has a result, reported, open).
import type { InheritState, Sign } from "./inheritSigns";

const TONE: Record<InheritState, string> = {
  inherited: "bg-blue-50 text-blue-700 ring-blue-200",
  changed: "bg-violet-50 text-violet-700 ring-violet-200",
  kept: "bg-slate-100 text-slate-600 ring-slate-200",
};
const ICON: Record<InheritState, string> = { inherited: "ri-arrow-down-line", changed: "ri-pencil-line", kept: "ri-lock-line" };
const WORD: Record<InheritState, string> = { inherited: "Inherited", changed: "Changed here", kept: "Kept" };

/** The inherited / changed / kept chip. Hover (title) explains why. Renders nothing without a sign. */
export function InheritSign({ sign: s, className = "" }: { sign: Sign | null | undefined; className?: string }) {
  if (!s) return null;
  const tip = `${WORD[s.state]}: ${s.from}${s.why ? ` – ${s.why}` : ""}`;
  return <span data-testid="inherit-sign" data-state={s.state} title={tip} aria-label={tip}
    className={`ml-1 inline-flex items-center gap-0.5 whitespace-nowrap rounded-full px-1.5 py-0.5 align-middle text-[10.5px] font-semibold leading-none ring-1 ring-inset ${TONE[s.state]} ${className}`}>
    <i className={`${ICON[s.state]} text-[11px]`} aria-hidden="true" />{s.from}
  </span>;
}
