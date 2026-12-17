// UNIT-STATUS-WITH-DATES (owner 2026-12-17): the outcome codes' short names and colours, and the database's refusal for missing activity dates.
// rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): display short codes and colours of the outcome list; no configurable value.
const SHORT: Record<string, string> = { "0": "N.R.", "20": "C", "30": "CNA", "40": "W", "41": "CLOS", "42": "W-INF", "51": "RPL-G", "52": "RPL-NG",
  "60": "CT", "61": "SUP", "70": "CA", "81": "NAS", "82": "NAS", "85": "NYS", "90": "NYA" };
// rule-policy: technical unit-status-codes 2026-12-02 owner (UNIT-STATUS-CODES): display short codes and colours of the outcome list; no configurable value.
export const UNIT_STATUS_TONE: Record<string, string> = Object.fromEntries([
  ...["20", "51", "60", "81"].map((c) => [c, "border-green-300 bg-green-50 text-green-900"]),
  ...["30", "40", "41", "42", "52", "61", "82"].map((c) => [c, "border-red-200 bg-red-50 text-red-900"]),
  ...["70", "90"].map((c) => [c, "border-yellow-300 bg-yellow-50 text-yellow-900"]),
  ...["0", "85"].map((c) => [c, "border-background-300 bg-background-100 text-foreground-700"])]);
export const unitStatusText = (code: string, label: string) => `${SHORT[code] ? `${SHORT[code]} - ` : ""}${label} (${code})`;
/** The database's own refusal for a result without its activity dates (lms_unit_students_avetmiss). */
export const asksForDates = (message: string) => /activity (start|end) date/i.test(message);


// UNIT-STATUS-BY-STAGE (owner 2026-12-17: "based on status of unit allow to change"): the statuses offered follow the unit's stage from its
// dates; the others are greyed out with the reason (screen rule: show only what can be done). A unit without dates offers every status.
// rule-policy: technical unit-status-by-stage 2026-12-17 owner (UNIT-STATUS-BY-STAGE): statuses offered by the unit's stage; no configurable value.
export type UnitStage = "not_started" | "studying" | "finished";
export const unitStageOf = (start: string | null | undefined, end: string | null | undefined, today: string): UnitStage | null =>
  !start ? null : start > today ? "not_started" : !end || end >= today ? "studying" : "finished";
const short = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" }) : "");
export const unitStageText = (stage: UnitStage | null, start?: string | null, end?: string | null) =>
  stage === "not_started" ? `Not started (starts ${short(start)})` : stage === "studying" ? `Studying now (until ${short(end)})` : stage === "finished" ? `Finished (ended ${short(end)})` : "No dates yet";
/** Why a status can't be picked at this stage, or null when it can. */
export function unitStatusBlocked(code: string, stage: UnitStage | null, start?: string | null, end?: string | null): string | null {
  if (!code || !stage) return null;
  // rule-policy: technical unit-status-by-stage 2026-12-17 owner (UNIT-STATUS-BY-STAGE): statuses offered by the unit's stage; no configurable value.
  if (code === "85") return stage === "not_started" ? null : `the unit has started (${short(start)})`;
  if (["70", "20", "30", "81", "82"].includes(code)) return stage === "not_started" ? `only once the unit starts (${short(start)})` : null;
  if (code === "90") return stage === "finished" ? null : `only after the unit ends (${short(end)})`;
  return null; // withdrawals, RPL, credit transfer, superseded and not reported: at any stage
}
