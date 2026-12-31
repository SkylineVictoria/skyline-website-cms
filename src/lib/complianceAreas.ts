/**
 * COMPLIANCE-MODULE section 1 (owner 2026-12-23): each compliance check's quality area and the role that looks after it, the score,
 * and the history of a check's state from the daily scores. Pure (no network), so scripts/test-staff-registration.ts checks it offline.
 * Quality areas: Outcome Standards for NVR RTOs 2025 (F2025L00354) QA1-QA4; Compliance Requirements 2025 and other laws (Privacy Act,
 * Spam Act, Student Identifiers Act, AVETMISS); CRICOS (ESOS Act 2000, National Code 2018).
 */
import type { CheckState, ComplianceItem } from "@/lib/complianceCheck";

export type AreaId = "qa1" | "qa2" | "qa3" | "qa4" | "req" | "cricos";
export interface Area { id: AreaId; name: string; what: string }

// rule-policy: regulatory compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the four quality areas of the Outcome Standards 2025, the Compliance Requirements and CRICOS; source https://www.legislation.gov.au/F2025L00354/asmade/text and https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
export const AREAS: Area[] = [
  { id: "qa1", name: "Training and assessment", what: "Quality area 1" },
  { id: "qa2", name: "Student support", what: "Quality area 2" },
  { id: "qa3", name: "Workforce", what: "Quality area 3" },
  { id: "qa4", name: "Governance", what: "Quality area 4" },
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed mapping or display; no configurable value.
  { id: "req", name: "Registration, reporting and law", what: "Compliance Requirements 2025, Privacy Act, AVETMISS, USI" },
  { id: "cricos", name: "CRICOS", what: "ESOS Act and National Code 2018" },
];

// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): which quality area each check belongs to and which role looks after it; no configurable value.
const MAP: Record<string, [AreaId, string]> = {
  provider: ["req", "CEO"], "fit-proper": ["req", "CEO"], avetmiss: ["req", "RTO Manager"], "avetmiss-81": ["req", "RTO Manager"],
  annual: ["req", "CEO"], certificates: ["req", "RTO Manager"], usi: ["req", "Admissions"], records: ["req", "RTO Manager"],
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed mapping or display; no configurable value.
  "qi-surveys": ["req", "RTO Manager"], "privacy-policy": ["req", "CEO"], "data-breach": ["req", "CEO"], "privacy-requests": ["req", "RTO Manager"],
  overseas: ["req", "CEO"], spam: ["req", "Marketing"],
  validation: ["qa1", "Academic Manager"],
  complaints: ["qa2", "Student Support"], policies: ["qa2", "RTO Manager"],
  "trainer-currency": ["qa3", "Academic Manager"],
  "risk-register": ["qa4", "CEO"], conflicts: ["qa4", "CEO"], improvement: ["qa4", "RTO Manager"], "third-parties": ["qa4", "RTO Manager"],
  "cricos-courses": ["cricos", "RTO Manager"], prisms: ["cricos", "Admissions"], under18: ["cricos", "Student Support"], agents: ["cricos", "Admissions"],
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed mapping or display; no configurable value.
  "commission-ban": ["cricos", "Finance"], transfer: ["cricos", "Student Support"], intervention: ["cricos", "Academic Manager"], progress: ["cricos", "Academic Manager"],
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed mapping or display; no configurable value.
  "suspend-cancel": ["cricos", "RTO Manager"], refunds: ["cricos", "Finance"], "contact-details": ["cricos", "Student Support"],
  "emergency-contact": ["cricos", "Student Support"], oshc: ["cricos", "Admissions"], "critical-incidents": ["cricos", "Student Support"],
  "contact-officer": ["cricos", "CEO"],
  // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
  "policies-review": ["qa4", "RTO Manager"], "policy-links": ["req", "RTO Manager"],
};

export interface AreaItem extends ComplianceItem { qa: AreaId; owner: string }
/** A check with its quality area and owner role (a new check not mapped yet sits under Registration, reporting and law). */
export function withArea(item: ComplianceItem): AreaItem {
  const [qa, owner] = MAP[item.id] ?? ["req", "RTO Manager"];
  return { ...item, qa, owner };
}

/** OK out of all checks, as a whole percent (checks not built yet are left out). */
export function scoreOf(items: { state: CheckState }[]): { ok: number; total: number; pct: number } {
  const counted = items.filter((i) => i.state !== "todo");
  const ok = counted.filter((i) => i.state === "ok").length;
  return { ok, total: counted.length, pct: counted.length ? Math.round((ok / counted.length) * 100) : 0 };
}

export function byArea(items: AreaItem[]): { area: Area; items: AreaItem[]; ok: number; fix: number; watch: number; pct: number }[] {
  return AREAS.map((area) => {
    const list = items.filter((i) => i.qa === area.id);
    return { area, items: list, ok: list.filter((i) => i.state === "ok").length, fix: list.filter((i) => i.state === "fix").length,
      watch: list.filter((i) => i.state === "watch").length, pct: scoreOf(list).pct };
  });
}

/** The states a check went through, from the daily scores (oldest first in, newest first out): only the days it changed. */
export function stateChanges(days: { day: string; states: Record<string, string> }[], id: string): { day: string; state: CheckState }[] {
  const out: { day: string; state: CheckState }[] = [];
  let last: string | undefined;
  for (const d of [...days].sort((a, b) => a.day.localeCompare(b.day))) {
    const s = d.states?.[id];
    if (!s || s === last) continue;
    out.push({ day: d.day, state: s as CheckState });
    last = s;
  }
  return out.reverse();
}

/** The address of a check's screen opened in a drawer over Compliance (the record drawer opens ?from=compliance addresses). */
export function fixAddress(go: string): string {
  const [path, query = ""] = go.split("?");
  const q = new URLSearchParams(query);
  q.set("from", "compliance");
  return `${path}?${q.toString()}`;
}

// rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): state words and colours, always with the word; no configurable value.
export const STATE_TEXT: Record<CheckState, { label: string; chip: string }> = {
  ok: { label: "OK", chip: "bg-emerald-100 text-emerald-800" },
  watch: { label: "To check", chip: "bg-amber-100 text-amber-800" },
  fix: { label: "Fix now", chip: "bg-red-100 text-red-800" },
  todo: { label: "Not checked", chip: "bg-background-100 text-foreground-700" },
};
