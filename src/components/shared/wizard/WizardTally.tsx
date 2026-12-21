import type { FieldTally } from "@/pages/agency/lib/wizardProgress";

/**
 * WIZARD-FIELD-TALLY (owner 2026-12-20: "out of 100 plus text boxes we are asking only few with hand ... put those numbers"): the boxes
 * of the form, how many the documents filled, how many were set automatically and how many were typed by hand.
 */
// rule-policy: technical wizard-field-tally 2026-12-20 owner (WIZARD-FIELD-TALLY): counts of filled boxes; display only, no configurable value.
export default function WizardTally({ tally, compact = false }: { tally: Pick<FieldTally, "total" | "left" | "scanned" | "auto" | "typed">; compact?: boolean }) {
  if (!tally.total) return null;
  const tiles = [
    // WIZARD-DEFAULTS-COUNTED (owner 2026-12-21): what is still to answer, not every box of the form (defaults count as answered).
    { n: tally.left, short: "to answer", label: tally.left ? "left to answer" : "all answered", icon: "ri-edit-2-line", tone: "text-foreground-900 bg-background-100" },
    { n: tally.scanned, short: "scanned", label: "read from documents", icon: "ri-scan-2-line", tone: "text-primary-800 bg-primary-50" },
    { n: tally.auto, short: "auto-set", label: "set automatically", icon: "ri-magic-line", tone: "text-sky-800 bg-sky-50" },
    { n: tally.typed, short: "typed by you", label: "typed by you", icon: "ri-keyboard-line", tone: "text-foreground-700 bg-background-50 ring-1 ring-background-200" },
  ];
  return (
    <div className={`grid grid-cols-4 gap-1.5 ${compact ? "" : "mt-2.5"}`} data-testid="wizard-tally">
      {tiles.map((tile) => (
        <div key={tile.label} className={`min-w-0 rounded-lg px-2 py-1.5 ${tile.tone}`}>
          <div className="flex items-center gap-1">
            <i className={`${tile.icon} text-xs opacity-70`} aria-hidden="true" />
            <span key={tile.n} className="scan-count text-base font-bold leading-none sm:text-lg">{tile.n}</span>
          </div>
          <div className="truncate text-[10px] leading-tight opacity-80 sm:text-[11px]"><span className="sm:hidden">{tile.short}</span><span className="max-sm:hidden">{tile.label}</span></div>
        </div>
      ))}
    </div>
  );
}
