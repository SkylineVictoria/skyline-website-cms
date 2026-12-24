/**
 * WORKBOOK-UNIT-EXACT (owner 2026-12-24, replaces "keep with a reason"): the unit code printed in a workbook must be the assessment's unit exactly;
 * another release (AURTTK002 / AURTTK102) is another unit. Pure, so the rule is tested without the screens; the database checks the same
 * (asm_workbook_unit_problem).
 */
// rule-policy: technical workbook-unit-exact 2026-12-24 owner (WORKBOOK-UNIT-EXACT): fixed; the rule is on All rules, no configurable value.
export interface UnitRef { code: string | null; name: string | null }
export interface UnitCheck {
  /** match: the same code; mismatch: another unit's workbook; unreadable: no code found, a person shows the page. Only match can be saved. */
  status: "match" | "mismatch" | "unreadable";
  found: UnitRef;
  selected: UnitRef;
  message: string | null;
}
const codeOf = (u: UnitRef) => (u.code ?? "").trim().toUpperCase();
export function checkUnit(found: UnitRef, selected: UnitRef): UnitCheck {
  const fc = codeOf(found), sc = codeOf(selected);
  if (!fc) return { status: "unreadable", found, selected, message: "No unit code could be read in this workbook. Show the page where it is printed." };
  if (fc === sc) return { status: "match", found, selected, message: null };
  return { status: "mismatch", found, selected, message: `This workbook is for ${fc}. You chose ${sc || "no unit"}. Upload the right file or switch to ${fc}.` };
}
