/**
 * UPLOAD-FIRST Add assessment (owner 2026-11-26), ASM-UNIT-CHECK and WORKBOOK-CODE-VOTE (owner 2026-12-24: a BSBOPS601 pack whose
 * cover header still said "Unit Code: BSBCRT611" was read as BSBCRT611): the unit and qualification codes the workbook names on its
 * first pages (one text per page). Unit: the code next to "Unit of competency Code" wins; else the code labelled "Unit Code" on the
 * most pages (a stale header on one page loses to the pages after it); else the code printed most often (training.gov.au unit codes:
 * 3 letters, 2-4 letters, 3-4 digits, maybe a letter). Qualification the same way with "Qualification ... Code" / "Course" labels
 * (3 letters + 5 digits, such as CPC30620; unit codes never match it). Ties go to the earlier page.
 */
// rule-policy: technical workbook-code-vote 2026-12-24 owner (WORKBOOK-CODE-VOTE): reads codes from a workbook; no configurable value.
const UNIT_CODE = "[A-Z]{3}[A-Z]{2,4}\\d{3,4}[A-Z]?";
const QUAL_CODE = "[A-Z]{3}\\d{5}";

function vote(texts: string[], re: RegExp): string | null {
  const counts = new Map<string, { n: number; first: number }>();
  texts.forEach((t, page) => {
    const seen = new Set<string>();
    for (const m of t.matchAll(re)) {
      const code = m[1].toUpperCase();
      if (seen.has(code)) continue; // one vote per page
      seen.add(code);
      const c = counts.get(code); if (c) c.n += 1; else counts.set(code, { n: 1, first: page });
    }
  });
  return [...counts.entries()].sort((a, b) => b[1].n - a[1].n || a[1].first - b[1].first)[0]?.[0] ?? null;
}
function mostPrinted(texts: string[], re: RegExp): string | null {
  const counts = new Map<string, number>();
  for (const t of texts) for (const m of t.matchAll(re)) counts.set(m[1].toUpperCase(), (counts.get(m[1].toUpperCase()) ?? 0) + 1);
  return [...counts.entries()].sort((x, y) => y[1] - x[1])[0]?.[0] ?? null;
}

export function codesFromPages(texts: string[]): { unit: string | null; qualification: string | null } {
  const unit = vote(texts, new RegExp(`unit\\s+of\\s+competency\\s*(?:details)?\\s*code\\s*[:-]?\\s*(${UNIT_CODE})\\b`, "gi"))
    ?? vote(texts, new RegExp(`unit\\s+code\\s*(?:&\\s*name)?\\s*[:-]?\\s*(${UNIT_CODE})\\b`, "gi"))
    ?? mostPrinted(texts, new RegExp(`\\b(${UNIT_CODE})\\b`, "g"));
  const qualification = vote(texts, new RegExp(`(?:qualification|course)[^:]{0,40}?code\\s*[:-]?\\s*(${QUAL_CODE})\\b`, "gi"))
    ?? vote(texts, new RegExp(`(?:qualification|course)\\s*(?:code)?\\s*(?:&\\s*name)?\\s*[:-]?\\s*(${QUAL_CODE})\\b`, "gi"))
    ?? mostPrinted(texts, new RegExp(`\\b(${QUAL_CODE})\\b`, "g"));
  return { unit, qualification };
}
