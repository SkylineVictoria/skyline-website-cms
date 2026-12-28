// STUDIO-LEVEL-VERSIONS (owner 2026-12-26): what each digit of a Document Studio version means. Shown wherever a new version is made
// or listed, in place of the old "size of the change" picker (the number now follows from where the change happened).
// rule-policy: technical studio-level-versions 2026-12-26 owner (STUDIO-LEVEL-VERSIONS): the version legend (fixed rule STUDIO-LEVEL-VERSIONS); display only.
export const VERSION_DIGITS = [
  ["1st", "this item itself was changed"], ["2nd", "something it uses directly changed"], ["3rd", "something further down changed"], ["4th", "a draft in progress (0 once published)"],
] as const;
/** A policy numbers its own versions by what changed (fixed rule STUDIO-POLICY-VERSIONS). */
export const POLICY_DIGITS = [
  ["1st", "a new document was uploaded"], ["2nd", "a clause was added, removed or replaced"], ["3rd", "the wording, or a new version of what it includes"], ["4th", "only the letterhead"],
] as const;

// rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value.
export default function VersionLegend({ own, policy, testId = "version-legend" }: { own?: boolean; policy?: boolean; testId?: string }) {
  return <div className="rounded-md border border-background-200 bg-background-50 p-2 text-xs text-foreground-700" data-testid={testId}>
    {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
    {own && !policy ? <p className="mb-1 font-medium text-foreground-900">This is a change to the item itself, so its first digit moves on (for example 1.2.1.0 becomes 2.0.0.0).</p> : null}
    {/* // rule-policy: technical studio-one-engine 2026-12-28 owner (STUDIO-ONE-ENGINE): versions, letterheads and linked content as the server enforces them (fixed rules STUDIO-ONE-ENGINE); no configurable value. */}
    <p className="flex flex-wrap gap-x-3 gap-y-0.5">{(policy ? POLICY_DIGITS : VERSION_DIGITS).map(([d, t]) => <span key={d}><span className="font-mono font-semibold">{d}</span> digit: {t}</span>)}</p>
  </div>;
}
