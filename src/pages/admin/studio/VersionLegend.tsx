// STUDIO-LEVEL-VERSIONS (owner 2026-12-26): what each digit of a Document Studio version means. Shown wherever a new version is made
// or listed, in place of the old "size of the change" picker (the number now follows from where the change happened).
// rule-policy: technical studio-level-versions 2026-12-26 owner (STUDIO-LEVEL-VERSIONS): the version legend (fixed rule STUDIO-LEVEL-VERSIONS); display only.
export const VERSION_DIGITS = [
  ["1st", "this item itself was changed"], ["2nd", "something it uses directly changed"], ["3rd", "something further down changed"], ["4th", "a draft in progress (0 once published)"],
] as const;

export default function VersionLegend({ own, testId = "version-legend" }: { own?: boolean; testId?: string }) {
  return <div className="rounded-md border border-background-200 bg-background-50 p-2 text-xs text-foreground-700" data-testid={testId}>
    {own ? <p className="mb-1 font-medium text-foreground-900">This is a change to the item itself, so its first digit moves on (for example 1.2.1.0 becomes 2.0.0.0).</p> : null}
    <p className="flex flex-wrap gap-x-3 gap-y-0.5">{VERSION_DIGITS.map(([d, t]) => <span key={d}><span className="font-mono font-semibold">{d}</span> digit: {t}</span>)}</p>
  </div>;
}
