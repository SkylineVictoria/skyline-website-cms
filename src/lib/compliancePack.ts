/**
 * COMPLIANCE-MODULE section 4 (owner 2026-12-23): Compliance › Self-assurance pack, the pure part (no network), so
 * scripts/test-staff-registration.ts checks it offline: the parts a pack can hold, the state words, the build form's check and the list filter.
 */
export type PackState = "building" | "ready" | "approved" | "failed";
export interface PackRow {
  id: string; period_from: string; period_to: string; areas: string[]; include_closed: boolean; cover_notes: string | null;
  state: PackState; failure: string | null; attempts: number; started_at: string; built_by_name: string | null; built_at: string | null;
  score_ok: number | null; score_total: number | null; contents: { title: string; page: number }[] | null;
  file_path: string | null; sha256: string | null; bytes: number | null;
  approver_name: string | null; approved_on: string | null; approved_path: string | null; approved_sha256: string | null; approved_bytes: number | null; created_at: string;
}
export interface PackEvent { id: string; pack_id: string; action: string; note: string | null; by_name: string | null; at: string }
export interface PackForm { from: string; to: string; areas: string[]; includeClosed: boolean; notes: string }

// rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): the parts a self-assurance pack can hold; no configurable value.
export const PACK_PARTS: { id: string; name: string; what: string }[] = [
  { id: "qa1", name: "Training and assessment", what: "Quality area 1" },
  { id: "qa2", name: "Student support", what: "Quality area 2" },
  { id: "qa3", name: "Workforce", what: "Quality area 3" },
  { id: "qa4", name: "Governance", what: "Quality area 4" },
  { id: "cricos", name: "CRICOS", what: "ESOS Act and National Code 2018" },
  { id: "req", name: "Registration, reporting and law", what: "Compliance Requirements 2025, Privacy Act, AVETMISS, USI" },
  { id: "registers", name: "Registers", what: "Counts and open risks and improvements" },
  { id: "validation", name: "Validation plan", what: "Each course's last and next validation" },
  { id: "policies", name: "Policies", what: "Every policy with its versions" },
];
export const partName = (id: string) => PACK_PARTS.find((p) => p.id === id)?.name ?? id;

// rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): the four state words and colours, always with the word; no configurable value.
export const PACK_STATE: Record<PackState, { label: string; chip: string }> = {
  building: { label: "Building", chip: "bg-sky-100 text-sky-800" },
  ready: { label: "Ready", chip: "bg-amber-100 text-amber-800" },
  approved: { label: "Approved", chip: "bg-emerald-100 text-emerald-800" },
  failed: { label: "Failed", chip: "bg-red-100 text-red-800" },
};
// rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): history words; no configurable value.
export const PACK_ACTION: Record<string, string> = {
  requested: "Build started", built: "Built and signed", failed: "Failed", retried: "Tried again", approved: "Approved by the CEO", downloaded: "Downloaded",
};

export const packScoreText = (p: Pick<PackRow, "score_ok" | "score_total">) =>
  p.score_total ? `${Math.round(((p.score_ok ?? 0) / p.score_total) * 100)}% (${p.score_ok} of ${p.score_total})` : "-";

/** A new pack's form: this calendar year up to today, every part, closed items left out. */
export function defaultForm(today: string): PackForm {
  return { from: `${today.slice(0, 4)}-01-01`, to: today, areas: PACK_PARTS.map((p) => p.id), includeClosed: false, notes: "" };
}

const days = (a: string, b: string) => Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86400000);
/** Why Build is greyed (empty = it can be pressed). The database checks the same. */
// rule-policy: technical compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): a pack covers up to three years, not ending after today, with at least one part; notes up to 2,000 characters; no configurable value.
export function buildReason(f: PackForm, today: string, o: { edit: boolean; switchView: boolean; building: boolean }): string {
  if (o.switchView) return "Switch view is read-only.";
  if (!o.edit) return "Only an Admin or RTO Manager builds a pack; the CEO approves it.";
  if (o.building) return "Another pack is being built. Wait for it to finish.";
  if (!/^\d{4}-\d{2}-\d{2}$/.test(f.from) || !/^\d{4}-\d{2}-\d{2}$/.test(f.to)) return "Choose the period's first and last day.";
  if (f.to < f.from) return "The last day is before the first day.";
  if (f.to > today) return "The period cannot end after today.";
  if (days(f.from, f.to) > 1100) return "A pack covers at most three years.";
  if (!f.areas.length) return "Choose at least one part to include.";
  if (f.notes.length > 2000) return "Notes for the cover are at most 2,000 characters.";
  return "";
}

/** Why Approve is greyed for this person (empty = they can approve). */
// rule-policy: security compliance-pack 2026-12-23 owner (COMPLIANCE-MODULE): only the CEO approves, only a ready pack, never in Switch view; no configurable value.
export function approveReason(p: Pick<PackRow, "state">, o: { ceo: boolean; switchView: boolean }): string {
  if (o.switchView) return "Switch view is read-only.";
  if (!o.ceo) return "Only the CEO approves a pack.";
  if (p.state === "approved") return "This pack is already approved.";
  if (p.state !== "ready") return "Only a ready pack can be approved.";
  return "";
}

/** Why Try again is greyed (empty = it can be pressed): a failed pack, or one still building after 10 minutes. */
export function retryReason(p: Pick<PackRow, "state" | "started_at">, o: { edit: boolean; switchView: boolean }, now = Date.now()): string {
  if (o.switchView) return "Switch view is read-only.";
  if (!o.edit) return "Only an Admin or RTO Manager builds a pack.";
  const stuck = p.state === "building" && now - Date.parse(p.started_at) > 10 * 60 * 1000;
  if (p.state !== "failed" && !stuck) return "Only a pack that failed can be tried again.";
  return "";
}

/** The list rule: search (period, who built or approved it, notes) and state. */
export function filterPacks(rows: PackRow[], search: string, state: string, fmt: (d: string) => string): PackRow[] {
  const q = search.trim().toLowerCase();
  return rows.filter((p) => (!state || p.state === state)
    && (!q || [fmt(p.period_from), fmt(p.period_to), p.built_by_name, p.approver_name, p.cover_notes].some((v) => String(v ?? "").toLowerCase().includes(q))));
}

/** The file name a pack downloads as. */
export const packFileName = (p: Pick<PackRow, "period_from" | "period_to">, approved: boolean) =>
  `Self-assurance pack ${p.period_from} to ${p.period_to}${approved ? " (approved)" : ""}.pdf`;
