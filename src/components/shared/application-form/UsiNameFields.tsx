import type { UsiState } from "@/lib/usi";
import { usiNameText, type UsiNameDraft } from "@/lib/usiCheck";

const INPUT = "h-9 w-full rounded-lg border border-background-300 bg-white px-2.5 text-sm text-foreground-900 focus:border-primary-500 focus:outline-none focus:ring-2 focus:ring-primary-100 disabled:opacity-60";
const LABEL = "mb-1 block text-xs font-medium text-foreground-700";
const PRIMARY = "inline-flex h-9 cursor-pointer items-center gap-1.5 rounded-lg bg-primary-500 px-3 text-sm font-semibold text-white transition-colors hover:bg-primary-600 disabled:cursor-not-allowed disabled:opacity-50";

/**
 * USI-REGISTRY-NAME (owner 2026-12-08): the name the USI Registry gave with the USI that Find found ("The USI is ... for <name>"), with
 * "Use this name for the USI" (it becomes the name Verify uses, never the application's passport name). When the Registry's message
 * could not be read cleanly it is shown as received instead of a guess.
 */
export function UsiRegistryName({ state, onUse, busy = false, disabled = false }: {
  state: Pick<UsiState, "registryName" | "registryMessage">;
  /** Saves the Registry's name as the USI name and verifies; absent: the name is only shown. */
  onUse?: () => void;
  busy?: boolean;
  disabled?: boolean;
}) {
  const name = usiNameText(state.registryName);
  if (!name && !state.registryMessage) return null;
  return (
    <div className="space-y-2 rounded-md border border-background-200 bg-white/70 p-2.5" data-testid="usi-registry-name">
      {name ? (
        <p>The USI Registry has this name: <strong className="font-semibold" data-testid="usi-registry-name-value">{name}</strong></p>
      ) : (
        <p data-testid="usi-registry-message">The USI Registry said: <q className="italic">{state.registryMessage}</q></p>
      )}
      {name && onUse ? (
        <button type="button" className={PRIMARY} disabled={busy || disabled} onClick={onUse} data-testid="usi-registry-use">
          <i className={busy ? "ri-loader-4-line animate-spin" : "ri-user-shared-line"} aria-hidden="true" />Use this name for the USI
        </button>
      ) : null}
    </div>
  );
}

/**
 * USI-REGISTRY-NAME / "Name as on your USI account" (owner 2026-12-08): first name + family name, or one name only. Verify and Find use
 * it instead of the application's name; the passport name stays the legal name for CoE, PRISMS and the offer letter.
 */
export default function UsiNameFields({ draft, onChange, isStudent, disabled = false, problem }: {
  draft: UsiNameDraft;
  onChange: (d: UsiNameDraft) => void;
  isStudent: boolean;
  disabled?: boolean;
  problem?: string;
}) {
  const set = (k: keyof UsiNameDraft, v: string | boolean) => onChange({ ...draft, [k]: v });
  return (
    <fieldset className="space-y-2" data-testid="usi-name-fields" disabled={disabled}>
      <legend className="text-sm font-semibold">{isStudent ? "Name as on your USI account" : "Name as on the student's USI account"}</legend>
      {draft.only ? (
        <div className="max-w-sm">
          <label className={LABEL} htmlFor="usi-name-single">Name (one name only)</label>
          <input id="usi-name-single" className={INPUT} value={draft.single} maxLength={40} autoComplete="off" onChange={(e) => set("single", e.target.value)} data-testid="usi-name-single" />
        </div>
      ) : (
        <div className="grid gap-3 sm:grid-cols-2">
          <div>
            <label className={LABEL} htmlFor="usi-name-first">First name</label>
            <input id="usi-name-first" className={INPUT} value={draft.first} maxLength={40} autoComplete="off" onChange={(e) => set("first", e.target.value)} data-testid="usi-name-first" />
          </div>
          <div>
            <label className={LABEL} htmlFor="usi-name-family">Family name</label>
            <input id="usi-name-family" className={INPUT} value={draft.family} maxLength={40} autoComplete="off" onChange={(e) => set("family", e.target.value)} data-testid="usi-name-family" />
          </div>
        </div>
      )}
      <label className="flex items-center gap-2 text-xs">
        <input type="checkbox" className="h-3.5 w-3.5 accent-primary-500" checked={draft.only} onChange={(e) => set("only", e.target.checked)} data-testid="usi-name-only" />
        Only one name
      </label>
      <p className="text-xs" data-testid="usi-name-hint">
        Log in at <a className="font-medium text-primary-700 underline-offset-2 hover:underline" href="https://www.usi.gov.au" target="_blank" rel="noreferrer">usi.gov.au</a> to see {isStudent ? "your" : "the"} name exactly as the Registry has it.
        {" "}This name is used only to check the USI: {isStudent ? "your" : "the"} passport name stays on the application.
      </p>
      {problem ? <p role="alert" className="text-xs text-red-800" data-testid="usi-name-problem">{problem}</p> : null}
    </fieldset>
  );
}
