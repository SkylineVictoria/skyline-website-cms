import type { WizardDoc } from "@/pages/agency/lib/wizardConfig";

// rule-policy: technical scan-fields-shown 2026-12-25 owner (SCAN-FIELDS-SHOWN): which values a document filled, for display only; no configurable value.
/** The values read from a document that fill a box of the form (labelled as the form labels them). */
export const scanReadValues = (doc: WizardDoc, label: (key: string) => string | undefined) =>
  Object.entries(doc.extracted ?? {}).filter(([key, value]) => String(value ?? "").trim() && label(key)).map(([key, value]) => ({ key, label: label(key) as string, value: String(value) }));
/** A read date (yyyy-mm-dd) shown as dd/mm/yyyy. */
export const scanShownValue = (value: string) => (/^\d{4}-\d{2}-\d{2}$/.test(value) ? value.split("-").reverse().join("/") : value);
