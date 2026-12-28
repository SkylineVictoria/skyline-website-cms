// XERO-BANK-TAX (owner 2026-12-28): the check of a tax file number while it is typed. The number is never stored: it goes through xero-push to Xero only.
/** Digits only; spaces and hyphens are how people write it. */
export const tfnDigits = (value: string): string => value.replace(/[\s-]/g, "");
// rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the tax office's own check digits; no configurable value.
const WEIGHTS = [1, 4, 3, 7, 5, 8, 6, 9, 10];
/** What is wrong with it, or "". Never repeats what was typed. */
export function tfnProblem(value: string): string {
  const n = tfnDigits(value);
  if (!n) return "Type the tax file number.";
  if (!/^\d{8,9}$/.test(n)) return "A tax file number has 9 digits (older ones have 8).";
  return n.length === 9 && WEIGHTS.reduce((sum, w, i) => sum + w * Number(n[i]), 0) % 11 !== 0 ? "This is not a real tax file number. Check each digit." : "";
}
