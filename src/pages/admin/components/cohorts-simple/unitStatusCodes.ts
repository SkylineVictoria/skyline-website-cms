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
// UNIT-STATUS-NO-CLASS (owner 2026-12-18): a unit with no class yet has no delivery location (NAT00120); the drawer asks for it
export const asksForLocation = (message: string) => /delivery location/i.test(message);


// The unit's stage from its dates, shown in the status drawer for information. UNIT-STATUS-ANY (owner 2026-12-17, replaces UNIT-STATUS-BY-STAGE):
// every status can be picked at any stage (credit transfer, RPL, imported students); the database checks each save.
export type UnitStage = "not_started" | "studying" | "finished";
export const unitStageOf = (start: string | null | undefined, end: string | null | undefined, today: string): UnitStage | null =>
  !start ? null : start > today ? "not_started" : !end || end >= today ? "studying" : "finished";
const short = (d: string | null | undefined) => (d ? new Date(`${d}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", timeZone: "UTC" }) : "");
export const unitStageText = (stage: UnitStage | null, start?: string | null, end?: string | null) =>
  stage === "not_started" ? `Not started (starts ${short(start)})` : stage === "studying" ? `Studying now (until ${short(end)})` : stage === "finished" ? `Finished (ended ${short(end)})` : "No dates yet";
