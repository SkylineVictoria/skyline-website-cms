import type { XeroHoursState, XeroPay, XeroPerson, XeroPersonDetails, XeroPersonStatus, XeroStaff } from "@/lib/hrmsApi";
import { fmtDate, money } from "@/lib/hrTime";

// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): the words for each state on Xero export; the database decides the state; no configurable value.
type Tone = "success" | "primary" | "warn" | "muted" | "accent";
/** The groups of the counts above the list, in the order the work is done. */
export const XERO_GROUPS: { key: string; label: string; of: XeroPersonStatus[] }[] = [
  { key: "suggested", label: "Suggested match", of: ["suggested"] }, { key: "choose", label: "Choose the match", of: ["choose"] }, { key: "gone", label: "Left Xero", of: ["gone", "terminated"] },
  { key: "missing", label: "Details missing", of: ["missing"] }, { key: "add", label: "Not in Xero", of: ["add"] }, { key: "different", label: "Different in Xero", of: ["different"] }, { key: "matched", label: "Matched", of: ["matched"] },
];
export const XERO_STATUS: Record<XeroPersonStatus, { label: string; tone: Tone }> = {
  matched: { label: "Matched", tone: "success" }, different: { label: "Different in Xero", tone: "warn" }, gone: { label: "Gone from Xero", tone: "primary" }, terminated: { label: "Left in Xero", tone: "primary" },
  suggested: { label: "Suggested match", tone: "warn" }, choose: { label: "Choose the match", tone: "primary" }, missing: { label: "Details missing", tone: "primary" }, add: { label: "Not in Xero", tone: "warn" },
};
export const HOURS_STATE: Record<XeroHoursState, { label: string; tone: Tone }> = {
  ready: { label: "Ready", tone: "accent" }, failed: { label: "Not sent", tone: "primary" }, sending: { label: "Being sent", tone: "warn" }, sent: { label: "Sent as draft", tone: "success" }, in_xero: { label: "Already in Xero", tone: "success" },
  check: { label: "Check in Xero", tone: "primary" }, salary: { label: "Salary", tone: "muted" }, none: { label: "No hours", tone: "muted" }, blocked: { label: "Not ready", tone: "primary" },
};

/** Why a person has this status, in a few words. */
export function statusNote(p: XeroPerson): string {
  switch (p.status) {
    case "missing": return p.missing.join(", ");
    case "suggested": return p.candidates[0]?.by === "email" ? "Same email in Xero" : "Same name, another email in Xero";
    case "choose": return p.twin ? "Two staff have this name" : "More than one possible match in Xero";
    case "different": { const rows = p.compare.filter((c) => c.state === "different" || c.state === "missing_there"), pay = rows.find((c) => c.field === "pay");
      const text = [...rows.filter((c) => c !== pay).map((c) => c.label), ...(pay ? [`Pay: Skyline ${pay.here}, Xero ${pay.there || "blank"}`] : [])].join(", ");
      return p.pending ? (p.pending.sending ? `Being updated. ${text}` : `Not updated in Xero yet: ${p.pending.reason} ${text}`) : text; }
    case "matched": return p.fill ? `Xero has ${p.fill} detail${p.fill === 1 ? "" : "s"} Skyline is missing` : "";
    default: return "";
  }
}

/** Said before pay is changed in Xero. */
export const PAY_WARNING = "Xero uses this rate for pay runs from now on. A pay run already started may keep the old rate.";
/** Pay in words, as the database writes it. */
export const payText = (p: Pick<XeroPay, "kind" | "amount" | "hoursWeek"> | null | undefined): string => (p?.kind === "hourly" && p.amount ? `Hourly ${money(p.amount)}` : p?.kind === "salary" && p.amount ? `Salary ${money(p.amount)} a year${Number(p.hoursWeek) ? `, ${Number(p.hoursWeek)} hours a week` : ""}`
  : p?.kind === "several" ? "More than one ordinary pay line" : p?.kind === "other" ? "Set by payroll in Xero" : "");

/** "phone, home address in Australia": what is still needed, inside a sentence. */
export const neededText = (labels: string[]) => labels.join(", ").toLowerCase().replace("australia", "Australia");

const DATES = ["dateOfBirth", "startDate"];
/** A detail as people read it. */
export const detailText = (field: string, value: string) => (value && DATES.includes(field) ? fmtDate(value, { day: "numeric", month: "short", year: "numeric" }) : value);

/** Exactly what is sent for a new employee, line by line. */
export function sentLines(d: XeroPersonDetails): [string, string][] {
  const a = d.address, name = [d.firstName, d.middleNames, d.lastName].filter(Boolean).join(" ");
  return [["Name", name], ["Email", d.email], ["Phone", d.phone], ["Date of birth", detailText("dateOfBirth", d.dateOfBirth)],
    ["Address", [a.line1, a.line2, [a.suburb, a.state, a.postcode].filter(Boolean).join(" ")].filter(Boolean).join(", ")], ["Start date", detailText("startDate", d.startDate)], ["Job title", d.jobTitle],
    ["Ordinary pay item", d.ordinaryRateName], ["Pay", !payText(d.pay) ? "" : d.pay.payable ? payText(d.pay) : `${payText(d.pay)} (payroll enters it in Xero)`], ["Employment type", d.employmentType === "EMPLOYEE" ? "Employee" : ""], ["Income type", d.incomeType === "SALARYANDWAGES" ? "Salary and wages" : "Payroll chooses it in Xero (working holiday visa)"]];
}

// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screens only; who may do what, what is missing and what is sent is decided on the server (fixedRules.ts); no configurable value.
/** Why nothing can be sent to Xero now ("" when it can). */
export const xeroBlocked = (x: Pick<XeroStaff, "connected" | "canAdd">) => (!x.connected ? "Connect Xero first." : x.canAdd === false ? "Sign in to Xero again on Xero export first." : "");
/** Matched to somebody who still works there. */
export const xeroMatched = (x: XeroStaff | null | undefined) => !!x?.connected && !!x.person?.xeroEmployeeId && x.person.status !== "gone" && x.person.status !== "terminated";
/** Worth asking whether a new employee goes to Xero as well. */
export const xeroAskable = (x: XeroStaff | null | undefined) => !!x?.connected && x.inPayroll && !!x.person && !x.person.xeroEmployeeId && !x.person.adding;
