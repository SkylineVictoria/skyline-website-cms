import type { FieldTally } from "@/pages/agency/lib/wizardProgress";

/**
 * WIZARD-FILLED-FOR-YOU: the answers filled without typing (from the passport, the other documents or what is on file). A side panel on
 * a wide screen; on a phone a closed strip above the questions that opens the same list.
 */
// rule-policy: technical wizard-filled-for-you 2026-12-20 owner (WIZARD-FILLED-FOR-YOU): lists answers filled from the documents; display only, no configurable value.
export default function WizardFilledForYou({ tally, currentScreen, as }: { tally: FieldTally; currentScreen: string; as: "strip" | "panel" }) {
  const items = tally.items;
  if (!items.length) return null;
  // WIZARD-FIELD-TALLY: "87 of 112 boxes filled for you"
  const heading = `${tally.filled} of ${tally.total} boxes filled in for you`;
  const list = (
    <ul className="mt-2 space-y-1.5">
      {items.map((item) => (
        <li key={item.key} className={`rounded-md px-2 py-1.5 ${item.screen === currentScreen ? "bg-green-50" : ""}`}>
          <div className="flex items-start gap-1.5 text-xs">
            <i className="ri-check-line mt-px text-green-700" aria-hidden="true" />
            <div className="min-w-0 flex-1">
              <div className="text-foreground-500">{item.label}</div>
              <div className="truncate font-medium text-foreground-900" title={item.value}>{item.value}</div>
            </div>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[10px] ${item.kind === "scanned" ? "bg-primary-50 text-primary-800" : "bg-sky-50 text-sky-800"}`}>{item.source}</span>
          </div>
        </li>
      ))}
    </ul>
  );
  return as === "strip" ? (
      <details className="mb-3 rounded-lg border border-green-200 bg-green-50/60 px-3 py-2 lg:hidden" data-testid="wizard-filled-strip">
        <summary className="cursor-pointer text-xs font-semibold text-green-800"><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />{heading}: no typing needed</summary>
        {list}
      </details>
  ) : (
      <aside className="hidden w-64 shrink-0 lg:block" data-testid="wizard-filled-panel" aria-label="Filled in for you">
        <div className="sticky top-0 max-h-[70vh] overflow-y-auto rounded-lg border border-green-200 bg-background-50 p-3">
          <p className="text-xs font-semibold text-green-800"><i className="ri-sparkling-2-line mr-1" aria-hidden="true" />{heading}</p>
          <p className="mt-0.5 text-[11px] text-foreground-500">{tally.scanned} read from your documents and {tally.auto} set automatically: no typing needed. Check them; change any that are wrong.</p>
          {list}
        </div>
      </aside>
  );
}
