import { brandText } from "@/lib/brandText";
import type { PayReady, PayrollInput, TaxForm, XeroCompare, XeroHoursLeave, XeroHoursState, XeroLinkState, XeroPerson, XeroPersonStatus, XeroStaff, XeroTaxHere } from "@/lib/hrmsApi";
import { fmtDate, fmtDateTime } from "@/lib/hrTime";

// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): the words for each state on Payroll; the database decides the state; no configurable value.
type Tone = "success" | "primary" | "warn" | "muted" | "accent";
/** The groups of the counts above the list, in the order the work is done. */
export const XERO_GROUPS: { key: string; label: string; of: XeroPersonStatus[] }[] = [
  { key: "suggested", label: "Suggested match", of: ["suggested"] }, { key: "choose", label: "Choose the match", of: ["choose"] }, { key: "gone", label: "Left Xero", of: ["gone", "terminated"] },
  { key: "missing", label: "Payroll details missing", of: ["missing"] }, { key: "add", label: "Not in Xero", of: ["add"] }, { key: "different", label: "Different in Xero", of: ["different"] }, { key: "matched", label: "Matched", of: ["matched"] },
];
export const XERO_STATUS: Record<XeroPersonStatus, { label: string; tone: Tone }> = {
  matched: { label: "Matched", tone: "success" }, different: { label: "Different in Xero", tone: "warn" }, gone: { label: "Gone from Xero", tone: "primary" }, terminated: { label: "Left in Xero", tone: "primary" },
  suggested: { label: "Suggested match", tone: "warn" }, choose: { label: "Choose the match", tone: "primary" }, missing: { label: "Payroll details missing", tone: "primary" }, add: { label: "Not in Xero", tone: "warn" },
};
export const HOURS_STATE: Record<XeroHoursState, { label: string; tone: Tone }> = {
  look: { label: "Needs a look", tone: "primary" }, blocked: { label: "Not ready", tone: "primary" }, check: { label: "Check in Xero", tone: "primary" }, failed: { label: "Not sent", tone: "primary" }, waiting: { label: "Waiting", tone: "warn" }, sending: { label: "Being sent", tone: "warn" },
  ready: { label: "Ready", tone: "accent" }, running: { label: "Period not ended", tone: "muted" }, done: { label: "In Xero", tone: "success" }, none: { label: "Nothing to send", tone: "muted" }, outside: { label: "Not in Xero", tone: "muted" },
};
/** Problems first. */
export const HOURS_ORDER = Object.fromEntries((Object.keys(HOURS_STATE) as XeroHoursState[]).map((k, i) => [k, i])) as Record<XeroHoursState, number>;

/** Why a person has this status, in a few words. */
export function statusNote(p: XeroPerson): string {
  switch (p.status) {
    case "missing": return p.missing.join(", ");
    case "suggested": return p.candidates[0]?.by === "email" ? "Same email in Xero" : "Same name, another email in Xero";
    case "choose": return p.twin ? "Two staff have this name" : "More than one possible match in Xero";
    case "different": { const rows = p.compare.filter((c) => c.state === "different" || c.state === "missing_there"), pay = rows.find((c) => c.field === "pay");
      const text = [...rows.filter((c) => c !== pay).map((c) => c.label), ...(pay ? [brandText(`Pay: Skyline ${pay.here}, Xero ${pay.there || "blank"}`)] : [])].join(", ");
      return p.pending ? (p.pending.sending ? `Being updated. ${text}` : `Not updated in Xero yet: ${p.pending.reason} ${text}`) : text; }
    case "matched": return p.fill ? brandText(`Xero has ${p.fill} detail${p.fill === 1 ? "" : "s"} Skyline is missing`) : "";
    default: return "";
  }
}

/** What the form still misses, by name. The database answers for what is saved; what was typed since then does not count as missing, and a blank tax file number does. */
export function stillMissing(fields: { field: string; label: string }[], form: { bank: Partial<Record<string, string>>; number: "" | "blank" | "given" }): { field: string; label: string }[] {
  const left = fields.filter((m) => (m.field === "tfn" ? form.number === "" : !["accountName", "bsb", "accountNumber"].includes(m.field) || !form.bank[m.field]?.trim() || m.label.startsWith("Shorter")));
  return [...left, ...(form.number === "blank" ? [{ field: "tfn", label: "Tax file number" }] : [])];
}
/** The parts of super that are still blank on the form. */
export function superMissing(s: NonNullable<PayrollInput["super"]>, accountSaved: boolean): string[] {
  const own = s.choice === "own" && !s.fundId && !s.fundName, smsf = s.choice === "smsf", need = (on: boolean, label: string) => (on ? [label] : []);
  return !s.choice ? ["where their super goes"] : [...need(own, "super fund"), ...need(smsf && !s.fundName.trim(), "name of the fund"), ...need(smsf && !s.fundAbn.trim(), "ABN of the fund"), ...need(smsf && !accountSaved && !(s.bsb.trim() && s.accountNumber.trim()), "bank account of the fund"),
    ...need(smsf && !s.accountName.trim(), "account name of the fund"), ...need(smsf && !s.serviceAddress.trim(), "electronic service address"), ...need(!s.member.trim(), "super member number")];
}
/** Xero no longer lets us in, or knows no organisation for this sign-in (for example after the Demo Company was reset). */
export const needsReconnect = (error: string) => /No Xero organisation is connected|needs to be reconnected/i.test(error);

/** Said before pay is changed in Xero. */
export const PAY_WARNING = "Xero uses this rate for pay runs from now on. A pay run already started may keep the old rate.";
/** "phone, home address in Australia": what is still needed, inside a sentence. */
export const neededText = (labels: string[]) => labels.join(", ").toLowerCase().replace("australia", "Australia").replace(/\bbsb\b/, "BSB");

// rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): words for the tax answers; the rules are in the database and fixedRules.ts; no configurable value.
export const RESIDENCY: Record<string, string> = { resident: "Australian resident", foreign: "Foreign resident" };
export const JOB_TYPE: Record<string, string> = { full_time: "Full time", part_time: "Part time", casual: "Casual" };
/** Why there is no tax file number. */
export const TFN_REASON: Record<string, string> = { PENDING: "Applied for", NOTQUOTED: "Not given", UNDER18: "Under 18", PENSIONER: "Pensioner" };
export const TFN_PROMISE = brandText("Goes to Xero only. Skyline does not keep it.");
export const PAYROLL_TAX = "Working holiday tax, seniors' offsets, extra withholding and approved variations are not asked here: payroll sets them in Xero.";
/** The tax answers in one line, as the database writes them ("" while one is missing). */
export const taxText = (t: Pick<XeroTaxHere, "whm" | "residency" | "threshold" | "loan" | "jobType">): string => {
  const loan = t.loan === "yes" ? "has a study or training loan" : "no study or training loan";
  if (!t.loan || !t.jobType) return "";
  if (t.whm) return `Payroll sets it in Xero (working holiday visa), ${loan}, ${JOB_TYPE[t.jobType].toLowerCase()}`;
  return !t.residency || (t.residency === "resident" && !t.threshold) ? "" : [RESIDENCY[t.residency], t.residency === "resident" && t.threshold === "yes" ? "claims the tax-free threshold" : "no tax-free threshold", loan, JOB_TYPE[t.jobType].toLowerCase()].join(", ");
};
export const taxFormOf = (t: XeroTaxHere): TaxForm => ({ taxResidency: t.residency, taxThreshold: t.residency === "foreign" ? "" : t.threshold, studyLoan: t.loan, jobType: t.jobType, tfn: "" });

/** Whether Xero has a tax file number, in words. */
export const tfnText = (t: XeroTaxHere, inXero: boolean) => (t.tfnReason ? `None: ${TFN_REASON[t.tfnReason]?.toLowerCase()}` : t.tfnGivenAt ? `Given to Xero ${fmtDateTime(t.tfnGivenAt)}${t.tfnGivenBy ? ` by ${t.tfnGivenBy}` : ""}` : inXero ? "In Xero" : "Not given yet");
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): words only; the database decides what differs; no configurable value.
/** One change Save makes in Xero: "Pay $50.00 to $60.00", "bank account". */
export const changeText = (c: XeroCompare): string => {
  if (c.field === "pay") { const [a, b] = c.there.startsWith("Hourly ") && c.here.startsWith("Hourly ") ? [c.there.slice(7), c.here.slice(7)] : [c.there, c.here]; return a ? `Pay ${a} to ${b}` : `Pay ${b}`; }
  return c.field === "startDate" && c.there ? `Start date ${detailText(c.field, c.there)} to ${detailText(c.field, c.here)}` : c.label.toLowerCase();
};

const DATES = ["dateOfBirth", "startDate"];
/** A detail as people read it. */
export const detailText = (field: string, value: string) => (value && DATES.includes(field) ? fmtDate(value, { day: "numeric", month: "short", year: "numeric" }) : value);

export const EMPTY_SUPER: NonNullable<PayrollInput["super"]> = { choice: "", fundId: "", fundName: "", fundAbn: "", usi: "", member: "", bsb: "", accountNumber: "", accountName: "", serviceAddress: "" };

// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): screens only; who may do what, what is missing and what is sent is decided on the server (fixedRules.ts); no configurable value.
/** Why nothing can be sent to Xero now ("" when it can). */
export const xeroBlocked = (x: Pick<XeroStaff, "connected" | "canAdd">) => (!x.connected ? "Connect Xero first." : x.canAdd === false ? "Sign in to Xero again in HR › Payroll › Payroll setup first." : "");
/** Matched to somebody who still works there. */
export const xeroMatched = (x: XeroStaff | null | undefined) => !!x?.connected && !!x.person?.xeroEmployeeId && x.person.status !== "gone" && x.person.status !== "terminated";

// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): words and suggestions on Payroll; the database decides the state and an Admin confirms every match; no configurable value.
export const LEAVE_STATE: Record<XeroHoursLeave["state"], { label: string; tone: Tone }> = {
  ready: { label: "Ready", tone: "accent" }, sending: { label: "Being sent", tone: "warn" }, sent: { label: "In Xero", tone: "success" }, check: { label: "Check in Xero", tone: "primary" }, failed: { label: "Not sent", tone: "primary" }, blocked: { label: "Not matched", tone: "primary" }, not_sent: { label: "Not sent", tone: "muted" },
};
export const xeroConnected = (s: XeroLinkState) => s.connection?.status === "connected" || Boolean(s.syncedAt && s.connection && s.connection.status !== "disabled" && s.connection.status !== "error");
/** What the sign-in allows is known only after a reading: a sign-in newer than the last reading ("" when there is none). */
export const xeroSignedInSince = (s: XeroLinkState) => (s.connection?.status === "connected" && s.syncedAt && Date.parse(s.connection.updatedAt) > Date.parse(s.syncedAt) && (s.canAdd === false || (s.access && !s.access.includes("payroll.settings"))) ? s.connection.updatedAt : "");
const leaveWords = (name: string) => name.toLowerCase().replace(/carers?/g, "carer").split(/[^a-z]+/).filter((w) => w.length > 2 && !["leave", "and", "the", "for", "paid"].includes(w));
/** The one Xero leave type that shares a telling word with ours, offered for a click; never matched by itself. */
export function likelyLeave(name: string, theirs: { id: string; name: string; isPaid: boolean }[]) {
  const mine = new Set(leaveWords(name)), hits = theirs.map((t) => ({ t, n: leaveWords(t.name).filter((w) => mine.has(w)).length })).filter((x) => x.n).sort((a, b) => b.n - a.n);
  return hits.length && (hits.length === 1 || hits[0].n > hits[1].n) ? hits[0].t : null;
}

/** One card of an employee: its Edit opens only these boxes, and its Save changes only them. */
export type PayPart = "personal" | "contact" | "job" | "pay" | "bank" | "tax" | "super";
/** The part a detail in Xero belongs to; the job title and the start date are on Details (HR-PEOPLE-CLEAR). */
export const partOf = (field: string): PayPart => (["firstName", "middleNames", "lastName", "dateOfBirth"].includes(field) ? "personal" : ["email", "phone", "address"].includes(field) ? "contact" : ["jobTitle", "startDate"].includes(field) ? "job" : field === "bank" ? "bank" : field === "tax" || field === "tfn" ? "tax" : field === "super" ? "super" : "pay");

const BANK = ["accountName", "bsb", "accountNumber"], TAX = ["taxResidency", "taxThreshold", "studyLoan", "jobType"];
export interface Thing { key: string; label: string; /** Where it is typed; "" = on the whole form. */ part: PayPart | ""; /** Saved in Skyline, not in Xero yet. */ here?: boolean }
/** What is left, one line per thing: the three bank boxes are one bank account, the tax questions one set of tax details. That they are not in Xero is a line of its own only when nothing else is left. */
export function thingsLeft(ready: PayReady): Thing[] {
  const of = (m: { field: string; label: string }): Thing => (BANK.includes(m.field) || m.field === "bank" ? { key: "bank", label: m.field === "bank" || m.label.startsWith("Shorter") ? m.label : "Bank account", part: "bank" } : TAX.includes(m.field) || m.field === "tax" ? { key: "tax", label: m.field === "tax" ? m.label : "Tax details", part: "tax" }
    : ["payBasis", "rate", "pay"].includes(m.field) ? { key: "rate", label: m.field === "pay" && m.label !== "Pay" ? m.label : "Pay rate", part: "pay" } : { key: m.field, label: m.label, part: ["match", "read", "calendar", "ordinaryRate", "changes"].includes(m.field) ? "" : partOf(m.field) });
  const all = [...new Map([...ready.missing.map(of), ...ready.warnings.map(of)].map((t) => [t.key, { ...t, here: !!t.part && /not in Xero yet/i.test(t.label) }])).values()], rest = all.filter((t) => t.key !== "match" || t.label !== "Not in Xero yet");
  return rest.length ? rest : all;
}
