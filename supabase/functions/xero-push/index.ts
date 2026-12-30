// =====================================================================
// xero-push: Xero Payroll AU (XERO-LINK 2026-12-06; XERO-EMPLOYEE-EXCHANGE, XERO-PAY-SYNC and XERO-BANK-TAX 2026-12-28; PAYROLL-ONE-PLACE 2026-12-29).
//
// Uses the Xero OAuth connection made in Integrations > Connections > Xero (integration_connections 'xero'; the organisation's own app keys
// saved there, else EF_XERO_CLIENT_ID / EF_XERO_CLIENT_SECRET; tokens renewed by accessToken()). HR admin only.
//   'sync'    reads the organisation, employees, pay items, payroll calendars and the details of matched people, and stores them.
//   'details' reads the details of the given matched people again.
//   'add'     creates employees in Xero, one by one: Xero is read again first, one add at a time per person, an idempotency key per request; then the person is read back.
//   'update'  sends the chosen details of one matched person. The person is read right before: what changed in Xero since the admin looked (`seen`) stops it. Of the pay template only the
//             one ordinary earnings line changes. When Xero does not take it, the reason is kept (hr_xero_update_failed) and the screen offers Retry.
//             Super: the fund is found in Xero or added, the membership is sent, then one super guarantee line when there is none. Regular extras: only the lines Skyline added change.
//   'funds'   looks up super funds by USI or ABN in Xero's own list of funds.
//   'calendar' creates the payroll calendar of a pay schedule in Xero (needs payroll.settings).
//   'preview' reads the calendars, the timesheets and the leave applications Xero already has for a pay period, then answers public.hr_xero_hours.
//   'push'    the same check, then approves the hours and locks the period as the signed-in Admin (hr_payroll_start: never the Admin's own hours), and per person: one timesheet is created as a draft and set to
//             approved, and every approved leave is sent once as a leave application. A draft that is there with the same lines is approved, never made twice. The timesheets are read back at the end: only what
//             Xero shows as approved is called approved. One person failing never stops the others.
//   'payrun'  reads the pay run of a period and answers pay, tax, super and net pay per person for the screen; with `prepare` it makes the draft first, once. A pay run is never posted from here.
//   'payslips' reads the hours of up to twenty payslips. Amounts of money are never stored or logged (both need payroll.payruns).
// 'sync', 'details' and 'preview' with `quiet` read Xero at most every five minutes.
// Field names, formats and limits follow Xero's published Payroll AU specification (XeroAPI/Xero-OpenAPI, read 2026-12-29).
// Xero's answers never reach logs; only Xero's validation messages and the listed details are kept (the ordinary pay for HR admins only, never in an error or a log).
// Bank and tax details are sent only on an Admin's click. A tax file number typed for a request goes from that request to Xero and nowhere else: it is not in the database, an answer, an error, a log or a key;
// one that Xero returns is dropped as soon as the answer is read. Of a bank account in Xero the database keeps the last 3 digits.
// =====================================================================
// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): Xero's API addresses, page size and limits; the rules are in the database and fixedRules.ts.
import { forTenant } from "../_shared/tenant.ts";
import { createClient } from "https://esm.sh/@supabase/supabase-js@2.57.4";
import { accessToken } from "../_shared/integrations/credentials.ts";
import { tfnDigits, tfnProblem } from "../_shared/validation/tfn.ts";
import { rtoEnv } from "../_shared/per-rto.ts";

const cors = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type, x-tenant-domain",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json", "Cache-Control": "no-store" } });
const API = "https://api.xero.com";
const PAYROLL = `${API}/payroll.xro/1.0`;
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const NO_ID = "00000000-0000-0000-0000-000000000000";
const PAGE = 100, MAX_PAGES = 20;
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): opening a screen reads Xero at most every five minutes; the rule is in fixedRules.ts.
const recent = (at: unknown) => typeof at === "string" && Date.now() - Date.parse(at) < 5 * 60 * 1000;
type Row = Record<string, unknown>;
export interface XeroAddress { line1?: string; line2?: string; suburb?: string; state?: string; postcode?: string }
export interface XeroDetails { firstName: string; middleNames: string; lastName: string; email: string; phone: string; dateOfBirth: string; startDate: string; jobTitle: string; address: XeroAddress;
  /** Payroll's own choices in Xero (XERO-EMPLOYMENT-DETAILS): the ordinary earnings rate, without which Xero refuses timesheets, and the employment and income type. */
  ordinaryRateId?: string; employmentType?: string; incomeType?: string;
  /** XERO-PAY-SYNC: the ordinary pay. Left out when Xero did not show the pay template. */ pay?: XeroPay;
  /** XERO-BANK-TAX: read from Xero, the account passes to the database, which keeps the last 3 digits. */ bank?: XeroBank; tax?: XeroTax;
  /** PAYROLL-ONE-PLACE. */ calendarId?: string; super?: XeroSuper; extras?: XeroExtra[] }
export interface XeroBank { count: number; /** A fixed amount goes to an account. */ split: boolean; bsb: string; number: string }
/** `tfn`: "number" (Xero has one), or why there is none. Skyline's own answers also have `whm` (payroll sets the tax) and `tfnReason`. */
export interface XeroTax { residency: string; threshold: string; loan: string; jobType: string; scale?: string; tfn?: string; whm?: boolean; tfnReason?: string; /** SLIT's rule: nobody is added without a number, and no reason goes in its place. */ numberRequired?: boolean }
/** PAYROLL-ONE-PLACE: the super memberships in Xero and the one super guarantee line. Skyline's own answer has `text` (blank until it is complete). */
export interface XeroSuper { memberships?: { id: string; fundId: string; number: string }[]; lines?: number; lineId?: string; text?: string }
export type ExtraKind = "allowance" | "deduction" | "reimbursement";
/** A regular extra: in Xero (`count` lines of that pay item), or here (`mine`: Skyline added the line; `removed`: taken off here; `gone`: no longer a pay item in Xero). */
export interface XeroExtra { kind: ExtraKind; id: string; amount: string; count?: number; description?: string; mine?: boolean; removed?: boolean; gone?: boolean }
/** What Skyline knows of the fund, for the request to Xero only. */
interface SuperHere { choice: string; chosenId: string; fundName: string; fundAbn: string; usi: string; member: string; accountName: string; serviceAddress: string; fundBsb: string; fundAccount: string; lineId: string; text: string; extras: XeroExtra[] }
export interface BankHere { accountName: string; bsb: string; accountNumber: string; /** "" when nobody chose one. */ statementText: string }
/** What goes in this request about the tax file number: the number as it was typed, or the reason there is none. */
type Tfn = { number?: string; reason?: string };
/** The ordinary earnings line: "50.00" an hour, or "85000.00" a year for "38" hours a week. "several" / "other": only payroll changes it. `payable` (ours): the chosen pay item takes an amount. */
export interface XeroPay { kind: "" | "hourly" | "salary" | "several" | "other"; amount: string; hoursWeek: string; payable?: boolean }

/** An answer for the screen, thrown from anywhere below. */
class Stop extends Error { constructor(public status: number, message: string, public extra: Row = {}) { super(message); } }
/** Xero asks us to wait (429). */
class Wait extends Error { constructor(public seconds: number, public daily: boolean) { super("wait"); } }
const DEMO = "Demo Company: do not send real staff details. Tick the box first.";
const waitText = (w: Wait) => w.daily ? "Xero's limit for today is used up. Try again tomorrow." : `Xero asks us to wait ${w.seconds} seconds. Try again after that.`;
const SIGN_IN = "Sign in to Xero again to allow adding employees.", RECONNECT = "Reconnect Xero once to use this (Integrations › Connections › Xero).";

/** Xero's "/Date(1700000000000+0000)/" to YYYY-MM-DD (ISO strings pass through). */
export function xeroDate(v: unknown): string | null {
  if (typeof v !== "string") return null;
  const m = v.match(/\/Date\((-?\d+)/);
  if (m) return new Date(Number(m[1])).toISOString().slice(0, 10);
  return ISO_DATE.test(v.slice(0, 10)) ? v.slice(0, 10) : null;
}
/** YYYY-MM-DD to the date format of Xero Payroll AU. */
export const toXeroDate = (iso: string) => `/Date(${Date.parse(`${iso}T00:00:00Z`)}+0000)/`;

/** Every date from..to (inclusive), YYYY-MM-DD. */
export function daysBetween(from: string, to: string): string[] {
  const out: string[] = [];
  for (let d = new Date(`${from}T00:00:00Z`); d <= new Date(`${to}T00:00:00Z`); d.setUTCDate(d.getUTCDate() + 1)) out.push(d.toISOString().slice(0, 10));
  return out;
}

const text = (v: unknown) => (typeof v === "string" ? v.trim() : "");
const number = (v: unknown) => { const n = typeof v === "number" ? v : typeof v === "string" && v.trim() ? Number(v) : NaN; return Number.isFinite(n) && n > 0 ? n : 0; };
const linesOf = (e: Row) => ((e.PayTemplate as Row | undefined)?.EarningsLines as Row[] | undefined) ?? [];
/** Whether a line of the pay template is ordinary pay: the employee's own ordinary pay item, or any pay item of that type. */
const isOrdinary = (e: Row, ordinary: readonly string[]) => (l: Row) => { const id = text(l.EarningsRateID); return !!id && (id === text(e.OrdinaryEarningsRateID) || ordinary.includes(id)); };
/** The ordinary pay of a Xero employee; undefined when the answer has no pay template. */
export function payOf(e: Row, ordinary: readonly string[] = []): XeroPay | undefined {
  if (!e.PayTemplate) return undefined;
  const lines = linesOf(e).filter(isOrdinary(e, ordinary)), none: XeroPay = { kind: "", amount: "", hoursWeek: "" };
  if (!lines.length) return none;
  if (lines.length > 1) return { ...none, kind: "several" };
  const [l] = lines, salary = l.CalculationType === "ANNUALSALARY";
  if (!salary && l.CalculationType !== "ENTEREARNINGSRATE") return { ...none, kind: "other" };
  const amount = number(salary ? l.AnnualSalary : l.RatePerUnit), week = number(l.NumberOfUnitsPerWeek);
  return amount ? { kind: salary ? "salary" : "hourly", amount: amount.toFixed(2), hoursWeek: salary && week ? String(week) : "" } : none;
}
// rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): Xero's own field names for hourly pay and salaries; the rules are in fixedRules.ts; no configurable value.
const amountOf = (p: XeroPay): Row => (p.kind === "salary" ? { AnnualSalary: Number(p.amount), NumberOfUnitsPerWeek: Number(p.hoursWeek) } : { RatePerUnit: Number(p.amount) });
const payLine = (rateId: string, p: XeroPay): Row => ({ EarningsRateID: rateId, CalculationType: p.kind === "salary" ? "ANNUALSALARY" : "ENTEREARNINGSRATE", ...amountOf(p) });
/** The pay template Xero has, with only the one ordinary line changed, or added when there is none. Every other line stays exactly as it was read. */
export function payTemplateWith(theirs: Row, ordinary: readonly string[], rateId: string, p: XeroPay): Row {
  const mine = isOrdinary(theirs, ordinary), lines = linesOf(theirs), has = payOf(theirs, ordinary)?.kind;
  return { ...(theirs.PayTemplate as Row), EarningsLines: lines.some(mine) ? lines.map((l) => (mine(l) ? (has ? { ...l, ...amountOf(p) } : payLine(text(l.EarningsRateID), p)) : l)) : [...lines, payLine(rateId, p)] };
}
// rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): Xero's own field names and codes; the rules are in fixedRules.ts; no configurable value.
const digits = (v: unknown) => (typeof v === "string" || typeof v === "number" ? String(v).replace(/\D/g, "") : ""), sameNumber = (a: string, b: string) => a.replace(/^0+/, "") === b.replace(/^0+/, "");
const REASONS = ["PENDING", "NOTQUOTED", "UNDER18", "PENSIONER"], BASIS: Record<string, string> = { full_time: "FULLTIME", part_time: "PARTTIME", casual: "CASUAL" };
export function bankOf(e: Row): XeroBank {
  const list = ((e.BankAccounts as Row[] | undefined) ?? []).filter((b) => digits(b.AccountNumber) || digits(b.BSB)), one = list.length === 1 ? list[0] : undefined;
  return { count: list.length, split: list.some((b) => number(b.Amount) > 0 || (list.length === 1 && b.Remainder === false)), bsb: digits(one?.BSB), number: digits(one?.AccountNumber) };
}
export function taxOf(e: Row): XeroTax {
  const t = (e.TaxDeclaration ?? {}) as Row, basis = text(t.EmploymentBasis), status = text(t.ResidencyStatus), scale = text(t.TaxScaleType), filled = !!(basis || status || scale), older = [t.HasHELPDebt, t.HasSFSSDebt, t.HasTradeSupportLoanDebt, t.HasStudentStartupLoan].includes(true);
  const residency = status === "AUSTRALIANRESIDENT" ? "resident" : status === "FOREIGNRESIDENT" ? "foreign" : status === "WORKINGHOLIDAYMAKER" || scale === "WORKINGHOLIDAYMAKER" ? "whm" : t.AustralianResidentForTaxPurposes === true ? "resident" : filled && t.AustralianResidentForTaxPurposes === false ? "foreign" : "";
  return { residency, threshold: !filled ? "" : t.TaxFreeThresholdClaimed === true ? "yes" : "no", loan: !filled ? "" : t.HasLoanOrStudentDebt === true || (typeof t.HasLoanOrStudentDebt !== "boolean" && older) ? "yes" : "no",
    jobType: Object.keys(BASIS).find((k) => BASIS[k] === basis) ?? (basis ? "other" : ""), scale, tfn: t.hasTfn === true ? "number" : REASONS.includes(text(t.TFNExemptionType)) ? text(t.TFNExemptionType) : "" };
}
/** The tax declaration with our answers in it; every other setting goes back exactly as it was read. A foreign resident has the foreign scale and never claims the threshold (Xero's rule). */
export function taxBody(theirs: Row, t: XeroTax | null, tfn: Tfn | null): Row {
  const out: Row = Object.fromEntries(Object.entries(theirs).filter(([k, v]) => !["TaxFileNumber", "hasTfn", "EmployeeID", "UpdatedDateUTC"].includes(k) && v !== null && v !== undefined && v !== ""));
  if (t) {
    out.EmploymentBasis = BASIS[t.jobType]; out.HasLoanOrStudentDebt = t.loan === "yes";
    if (!t.whm) {
      const foreign = t.residency === "foreign", scale = text(out.TaxScaleType);
      out.ResidencyStatus = foreign ? "FOREIGNRESIDENT" : "AUSTRALIANRESIDENT"; out.AustralianResidentForTaxPurposes = !foreign; out.TaxFreeThresholdClaimed = !foreign && t.threshold === "yes";
      if (foreign ? scale !== "HORTICULTURISTORSHEARER" : !scale || scale === "FOREIGN") out.TaxScaleType = foreign ? "FOREIGN" : "REGULAR";
    }
  }
  if (tfn?.number) { out.TaxFileNumber = tfn.number; delete out.TFNExemptionType; } else if (tfn?.reason) out.TFNExemptionType = tfn.reason;
  return out;
}
export const bankBody = (b: BankHere, theirs?: Row): Row[] => [{ StatementText: b.statementText || text(theirs?.StatementText) || "SLIT Pay", AccountName: b.accountName, BSB: b.bsb, AccountNumber: b.accountNumber, Remainder: true }];
const sameBank = (x: XeroBank, b: BankHere) => x.count === 1 && !x.split && x.bsb === b.bsb && sameNumber(x.number, b.accountNumber);
const sameTax = (x: XeroTax, t: XeroTax) => x.loan === t.loan && x.jobType === t.jobType && (!!t.whm || (x.residency === t.residency && x.threshold === (t.residency === "foreign" ? "no" : t.threshold)));
const sendable = (d: XeroDetails) => !!(d.ordinaryRateId && d.pay?.payable && d.pay.amount && (d.pay.kind === "hourly" || (d.pay.kind === "salary" && number(d.pay.hoursWeek))));
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): Xero's own field names for super and the lines of a pay template; the rules are in fixedRules.ts; no configurable value.
const LINES: Record<ExtraKind, [string, string]> = { allowance: ["EarningsLines", "EarningsRateID"], deduction: ["DeductionLines", "DeductionTypeID"], reimbursement: ["ReimbursementLines", "ReimbursementTypeID"] };
const templateOf = (e: Row) => (e.PayTemplate ?? {}) as Row, listOf = (e: Row, key: string) => (templateOf(e)[key] as Row[] | undefined) ?? [], extraAmount = (l: Row) => number(l.FixedAmount) || number(l.Amount) || number(l.RatePerUnit);
const guarantee = (l: Row) => l.ContributionType === "SGC", memberships = (e: Row) => (e.SuperMemberships as Row[] | undefined) ?? [];
export function superOf(e: Row): XeroSuper | undefined {
  if (!e.PayTemplate && !e.SuperMemberships) return undefined;
  const sgc = listOf(e, "SuperLines").filter(guarantee);
  return { memberships: memberships(e).map((m) => ({ id: text(m.SuperMembershipID), fundId: text(m.SuperFundID), number: text(m.EmployeeNumber) })), lines: sgc.length, lineId: sgc.length === 1 ? text(sgc[0].SuperMembershipID) : "" };
}
export function extrasOf(e: Row, ordinary: readonly string[] = []): XeroExtra[] | undefined {
  if (!e.PayTemplate) return undefined;
  const out = new Map<string, XeroExtra>(), mine = isOrdinary(e, ordinary);
  for (const kind of Object.keys(LINES) as ExtraKind[]) for (const l of listOf(e, LINES[kind][0])) {
    const id = text(l[LINES[kind][1]]); if (!id || (kind === "allowance" && mine(l))) continue;
    const had = out.get(kind + id), n = extraAmount(l); if (had) had.count!++; else out.set(kind + id, { kind, id, amount: n ? n.toFixed(2) : "", count: 1 });
  }
  return [...out.values()];
}
/** The pay template with Skyline's extras in it. A line that payroll made is left as it is, whatever its amount. */
export function templateWithExtras(template: Row, extras: XeroExtra[]): { template: Row; made: XeroExtra[]; gone: XeroExtra[] } {
  const out: Row = { ...template }, made: XeroExtra[] = [], gone: XeroExtra[] = [];
  for (const x of extras) {
    const [key, idKey] = LINES[x.kind], lines = (out[key] as Row[] | undefined) ?? [], there = lines.filter((l) => l[idKey] === x.id), amount = Number(x.amount);
    if (x.removed) { if (x.mine && there.length === 1) out[key] = lines.filter((l) => l[idKey] !== x.id); if (!there.length || (x.mine && there.length === 1)) gone.push(x); continue; }
    if (x.gone) continue;
    const value: Row = x.kind === "allowance" ? { FixedAmount: amount } : { Amount: amount };
    if (!there.length) { out[key] = [...lines, { [idKey]: x.id, ...(x.kind === "allowance" ? { CalculationType: "ENTEREARNINGSRATE" } : x.kind === "deduction" ? { CalculationType: "FIXEDAMOUNT" } : {}), ...value, ...(x.kind === "reimbursement" && x.description ? { Description: x.description } : {}) }]; made.push(x); }
    else if (there.length === 1 && x.mine) { out[key] = lines.map((l) => (l[idKey] === x.id ? { ...l, ...(x.kind === "allowance" && l.FixedAmount === undefined && l.Amount !== undefined ? { Amount: amount } : value) } : l)); made.push(x); }
  }
  return { template: out, made, gone };
}
/** The pay template with one super guarantee line on this membership: added when there is none, moved only when Skyline made it. */
export function templateWithSuper(template: Row, membershipId: string, mine: string, accounts: Row = {}): Row {
  const lines = (template.SuperLines as Row[] | undefined) ?? [], has = lines.find(guarantee);
  if (!has) return { ...template, SuperLines: [...lines, { SuperMembershipID: membershipId, ContributionType: "SGC", CalculationType: "STATUTORY", ...accounts }] };
  return { ...template, SuperLines: lines.map((l) => (guarantee(l) && mine && l.SuperMembershipID === mine ? { ...l, SuperMembershipID: membershipId } : l)) };
}
/** The fund in Xero that Skyline's answer means: the one that was chosen, the same USI, or for a self-managed fund the same ABN. */
export function findFund(funds: Row[], s: { choice: string; chosenId: string; usi: string; fundAbn: string }): Row | undefined {
  return funds.find((f) => !!s.chosenId && f.SuperFundID === s.chosenId) ?? (s.choice === "own" && s.usi ? funds.find((f) => text(f.USI).toUpperCase() === s.usi.toUpperCase()) : undefined)
    ?? (s.choice === "smsf" && s.fundAbn ? funds.find((f) => f.Type === "SMSF" && digits(f.ABN) === s.fundAbn) : undefined);
}
const fundRow = (f: Row) => ({ id: text(f.SuperFundID), name: text(f.Name), type: text(f.Type), abn: digits(f.ABN), usi: text(f.USI) });
/** The details of a Xero employee that Skyline compares; nothing else of the answer is kept. */
export function detailsOf(e: Row, ordinary: readonly string[] = []): XeroDetails {
  const a = (e.HomeAddress ?? {}) as Row, pay = payOf(e, ordinary), sup = superOf(e), extras = extrasOf(e, ordinary);
  return { firstName: text(e.FirstName), middleNames: text(e.MiddleNames), lastName: text(e.LastName), email: text(e.Email), phone: text(e.Mobile) || text(e.Phone),
    dateOfBirth: xeroDate(e.DateOfBirth) ?? "", startDate: xeroDate(e.StartDate) ?? "", jobTitle: text(e.JobTitle),
    address: { line1: text(a.AddressLine1), line2: text(a.AddressLine2), suburb: text(a.City), state: text(a.Region), postcode: text(a.PostalCode) },
    ordinaryRateId: text(e.OrdinaryEarningsRateID) === NO_ID ? "" : text(e.OrdinaryEarningsRateID), employmentType: text(e.EmploymentType), incomeType: text(e.IncomeType), ...(pay ? { pay } : {}), bank: bankOf(e), tax: taxOf(e),
    calendarId: text(e.PayrollCalendarID) === NO_ID ? "" : text(e.PayrollCalendarID), ...(sup ? { super: sup } : {}), ...(extras ? { extras } : {}) };
}

const FIELDS = ["firstName", "middleNames", "lastName", "email", "phone", "dateOfBirth", "address", "startDate", "jobTitle", "ordinaryRate", "employmentType", "incomeType", "pay", "bank", "tax", "tfn", "calendar", "super", "extras"] as const;
/** Payroll's own choices: filled in only when they are blank in Xero. */
const PAYROLL_OWN: readonly string[] = ["ordinaryRate", "employmentType", "incomeType", "calendar"];
/** The chosen details in Xero's own field names. An empty value is left out: Xero's value is never blanked. */
export function employeeBody(d: XeroDetails, fields: readonly string[] = FIELDS): Row {
  const out: Row = {}, want = (f: string) => fields.includes(f);
  if (want("firstName") && d.firstName) out.FirstName = d.firstName;
  if (want("middleNames") && d.middleNames) out.MiddleNames = d.middleNames;
  if (want("lastName") && d.lastName) out.LastName = d.lastName;
  if (want("email") && d.email) out.Email = d.email;
  if (want("phone") && d.phone) {
    const local = d.phone.replace(/^\+61/, "0");
    if (/^\+61[2378]/.test(d.phone)) out.Phone = local; else out.Mobile = local;
  }
  if (want("dateOfBirth") && d.dateOfBirth) out.DateOfBirth = toXeroDate(d.dateOfBirth);
  if (want("startDate") && d.startDate) out.StartDate = toXeroDate(d.startDate);
  if (want("jobTitle") && d.jobTitle) out.JobTitle = d.jobTitle;
  if (want("address") && d.address?.line1) out.HomeAddress = { AddressLine1: d.address.line1, ...(d.address.line2 ? { AddressLine2: d.address.line2 } : {}), City: d.address.suburb, Region: d.address.state, PostalCode: d.address.postcode, Country: "AUSTRALIA" };
  if (want("ordinaryRate") && d.ordinaryRateId) out.OrdinaryEarningsRateID = d.ordinaryRateId;
  if (want("calendar") && d.calendarId) out.PayrollCalendarID = d.calendarId;
  if (want("pay") && sendable(d)) out.PayTemplate = { EarningsLines: [payLine(d.ordinaryRateId!, d.pay!)] };
  if (want("employmentType") && d.employmentType) out.EmploymentType = d.employmentType;
  if (want("incomeType") && d.incomeType) out.IncomeType = d.incomeType;
  return out;
}

export interface LeaveToSend { requestId: string; leaveTypeId: string; type: string; isPaid: boolean; from: string; to: string; periods: { from: string; to: string; hours: number }[]; attempt?: number }
export interface HoursPerson { profileId: string; name: string; xeroEmployeeId: string; days: { date: string; ordinary: number; overtime: number; holiday?: number }[]; /** Earlier tries Xero refused, or deleted there. */ attempt?: number;
  /** There is a timesheet to create or approve. */ send?: boolean; /** The draft that is in Xero already. */ timesheetId?: string; leave?: LeaveToSend[] }
/** One DRAFT timesheet: ordinary hours, overtime and paid public holidays on their own pay items (the same item: added up), one number per day of the period. Leave is never on it. */
export function timesheetBody(p: HoursPerson, from: string, to: string, ordinaryId: string, overtimeId: string | null, holidayId: string = ordinaryId): Row {
  const at = new Map(p.days.map((d) => [d.date, d])), days = daysBetween(from, to), units = new Map<string, number[]>();
  for (const [id, kind] of [[ordinaryId, "ordinary"], [overtimeId, "overtime"], [holidayId, "holiday"]] as [string | null, "ordinary" | "overtime" | "holiday"][]) {
    if (!id) continue;
    const had = units.get(id); units.set(id, days.map((d, i) => Math.round(((had?.[i] ?? 0) + Number(at.get(d)?.[kind] ?? 0)) * 100) / 100));
  }
  const lines = [...units].map(([EarningsRateID, NumberOfUnits]) => ({ EarningsRateID, NumberOfUnits })).filter((l) => l.NumberOfUnits.some((u) => u > 0));
  return { EmployeeID: p.xeroEmployeeId, StartDate: toXeroDate(from), EndDate: toXeroDate(to), Status: "DRAFT", TimesheetLines: lines };
}

/** The same hours, on the same pay items and days. */
export function sameTimesheet(a: Row, b: Row): boolean {
  const flat = (t: Row) => { const out = new Map<string, number>(); for (const l of (t.TimesheetLines as Row[] | undefined) ?? []) ((l.NumberOfUnits as unknown[] | undefined) ?? []).forEach((u, i) => { const n = Number(u) || 0, k = `${text(l.EarningsRateID)}|${i}`; if (n) out.set(k, (out.get(k) ?? 0) + n); }); return out; };
  const x = flat(a), y = flat(b);
  return x.size === y.size && [...x].every(([k, n]) => Math.abs(n - (y.get(k) ?? 0)) < 0.005);
}
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): Xero's own field names for leave; the rules are in fixedRules.ts; no configurable value.
/** One leave with Skyline's hours in each pay period. */
export function leaveBody(employeeId: string, l: LeaveToSend): Row {
  return { EmployeeID: employeeId, LeaveTypeID: l.leaveTypeId, Title: l.type.slice(0, 50), StartDate: toXeroDate(l.from), EndDate: toXeroDate(l.to), LeavePeriods: l.periods.map((p) => ({ PayPeriodStartDate: toXeroDate(p.from), PayPeriodEndDate: toXeroDate(p.to), NumberOfUnits: p.hours })) };
}
/** A leave application of Xero as Skyline compares it. */
export function leaveOf(a: Row) {
  const periods = (a.LeavePeriods as Row[] | undefined) ?? [], all = (s: string) => periods.length > 0 && periods.every((p) => p.LeavePeriodStatus === s);
  return { applicationId: text(a.LeaveApplicationID), xeroEmployeeId: text(a.EmployeeID), leaveTypeId: text(a.LeaveTypeID), from: xeroDate(a.StartDate) ?? "", to: xeroDate(a.EndDate) ?? "",
    hours: Math.round(periods.reduce((n, p) => n + (Number(p.NumberOfUnits) || 0), 0) * 100) / 100, status: all("REJECTED") ? "REJECTED" : periods.some((p) => p.LeavePeriodStatus === "REQUESTED") ? "REQUESTED" : "SCHEDULED" };
}

/** Everything a Xero sign-in allows, read from the token itself; null when it does not say. */
export function access(token: string): string[] | null {
  try {
    const said = (JSON.parse(atob(token.split(".")[1].replace(/-/g, "+").replace(/_/g, "/"))) as { scope?: string | string[] }).scope;
    return Array.isArray(said) ? said : typeof said === "string" ? said.split(" ") : null;
  } catch { return null; }
}
export const allowed = (token: string, scope: string): boolean | null => access(token)?.includes(scope) ?? null;

/** The same request always has the same key, so Xero does it once. */
async function idempotencyKey(kind: string, parts: string[]) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(parts.join("|")));
  return `skyline-${kind}-${[...new Uint8Array(hash)].map((b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** A text without tax file and account numbers: the ones of this request, and any other long number. Dates stay. */
export function scrub(said: string, secrets: readonly string[] = []): string {
  const known = secrets.map((x) => digits(x)).filter((x) => x.length > 3).map((x) => x.split("").join("[ .-]?"));
  return (known.length ? said.replace(new RegExp(known.join("|"), "g"), "•••") : said).replace(/\b(\d{4}-\d{2}-\d{2})\b|\d(?:[ .-]?\d){5,}/g, (_, date) => date ?? "•••");
}
/** The body as it is hashed for the key: a tax file number is left out. */
const forKey = (employee: Row) => JSON.stringify(employee, (k, v) => (k === "TaxFileNumber" ? "given" : v));
/** Xero's validation messages only (never tokens or full bodies). */
function messages(data: unknown, secrets: readonly string[] = []): string[] {
  const out = new Set<string>();
  const walk = (v: unknown) => {
    if (Array.isArray(v)) v.forEach(walk);
    else if (v && typeof v === "object") for (const [k, x] of Object.entries(v)) { if (["Message", "message", "Detail", "detail"].includes(k) && typeof x === "string") out.add(x.slice(0, 300)); else walk(x); }
  };
  walk(data);
  return [...out].slice(0, 10).map((m) => scrub(m, secrets));
}

function xeroClient(token: string) {
  const call = async (tenant: string | null, path: string, init: RequestInit & { headers?: Record<string, string> } = {}) => {
    const res = await fetch(path, { ...init, headers: { Authorization: `Bearer ${token}`, Accept: "application/json", ...(tenant ? { "Xero-tenant-id": tenant } : {}), ...(init.body ? { "Content-Type": "application/json" } : {}), ...init.headers },
      signal: AbortSignal.timeout(20000), redirect: "error" });
    const body = await res.text();
    if (res.status === 429) { const s = Number(res.headers.get("retry-after")); throw new Wait(Number.isFinite(s) && s > 0 ? Math.ceil(s) : 60, /day/i.test(res.headers.get("x-rate-limit-problem") ?? "")); }
    let data: Row | null = null; try { data = body ? JSON.parse(body) : null; } catch { data = null; }
    // a tax file number is dropped here, before anything looks at the answer; only that there is one is known
    for (const e of (data?.Employees as Row[] | undefined) ?? []) { const t = e?.TaxDeclaration as Row | undefined; if (t && "TaxFileNumber" in t) { if (digits(t.TaxFileNumber) || text(t.TaxFileNumber)) t.hasTfn = true; delete t.TaxFileNumber; } }
    return { ok: res.ok, status: res.status, data };
  };
  const read = async (tenant: string | null, path: string, what: string, headers?: Record<string, string>) => {
    const r = await call(tenant, path, { headers });
    if (r.status === 401) throw new Stop(409, "Xero needs to be reconnected (Integrations › Connections › Xero).", { code: "sign_in" });
    if (r.status === 403) throw new Stop(502, "Xero refused payroll access. Reconnect Xero and allow payroll.", { code: "sign_in" });
    // rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): words only; a Demo Company that was just reset refuses payroll until Payroll was opened there once; no configurable value.
    if (!r.ok) throw new Stop(502, `Xero ${what} could not be read (Xero answered ${r.status}).`, { details: [...messages(r.data), ...(what === "employees" ? ["If the Demo Company was just reset, open Payroll in Xero once, then press Read again."] : [])] });
    return r.data;
  };
  const pages = async (tenant: string, path: string, key: string, what: string, headers?: Record<string, string>) => {
    const all: Row[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const list = ((await read(tenant, `${path}?page=${page}`, what, headers))?.[key] as Row[] | undefined) ?? [];
      all.push(...list);
      if (list.length < PAGE) return all;
    }
    throw new Stop(502, `There are too many Xero ${what} to check. Nothing was sent.`);
  };
  return { call, read, pages };
}
type Client = ReturnType<typeof xeroClient>;
const TFN_WORDS = /tax\s*file|\btfn\b/i;
const TAX_WORDS = /tax|residen|threshold|stud(y|ent)|\bloan|employment\s*basis|exemption/i;

const employeeRow = (e: Row) => ({ id: e.EmployeeID, firstName: e.FirstName, lastName: e.LastName, email: e.Email, status: e.Status, payrollCalendarId: e.PayrollCalendarID });
const calendarRows = (data: Row | null) => ((data?.PayrollCalendars as Row[] | undefined) ?? [])
  .map((x) => ({ id: String(x.PayrollCalendarID ?? ""), name: String(x.Name ?? ""), type: String(x.CalendarType ?? ""), startDate: xeroDate(x.StartDate), paymentDate: xeroDate(x.PaymentDate) })).filter((x) => x.id);

/** The update this request is about, once it is known who asks. */
type Job = { failed?: (reason: string) => Promise<unknown>; /** What is still not in Xero, when that is less than what was chosen. */ left?: string[]; /** A tax file number that Xero did not take before and that is not in this request: it stays on the list. */ owed?: string };
Deno.serve(forTenant(async (req: Request) => { const job: Job = {}; return await settle(await handle(req, job), job); }));
/** An update that did not reach Xero is kept with its reason. */
async function settle(res: Response, job: Job): Promise<Response> {
  if (job.failed && res.status >= 400) {
    try {
      const said = await res.clone().json() as { error?: string; code?: string; details?: string[] };
      // the amounts stay out of what is kept
      // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): an update that did not reach Xero is shown with its reason until it does; the rules are in fixedRules.ts; no configurable value.
      if (said.code !== "demo" && said.code !== "busy") await job.failed(said.code === "changed" ? "It changed in Xero after you looked. Nothing was changed there." : [said.error, ...(said.details ?? [])].filter(Boolean).join(" "));
    } catch { /* the screen still shows both sides */ }
  }
  return res;
}
/** What went wrong, for the screen. */
function refusal(e: unknown): Response {
  if (e instanceof Stop) return json({ error: e.message, ...e.extra }, e.status);
  if (e instanceof Wait) return json({ error: waitText(e), waitSeconds: e.seconds, code: "wait" }, 429);
  return json({ error: "Xero could not be reached. Try again." }, 502);
}

async function handle(req: Request, job: Job): Promise<Response> {
  if (req.method === "OPTIONS") return new Response("ok", { headers: cors });
  if (req.method !== "POST") return json({ error: "Method not allowed." }, 405);
  try {
    const url = Deno.env.get("SUPABASE_URL") ?? "", anon = Deno.env.get("SUPABASE_ANON_KEY") ?? "", service = Deno.env.get("SUPABASE_SERVICE_ROLE_KEY") ?? "";
    const authorization = req.headers.get("Authorization") ?? "";
    if (!authorization.startsWith("Bearer ")) return json({ error: "Sign in required." }, 401);
    const caller = createClient(url, anon, { global: { headers: { Authorization: authorization } }, auth: { persistSession: false } });
    const { data: who, error: whoError } = await caller.auth.getUser();
    if (whoError || !who.user) return json({ error: "Sign in required." }, 401);
    const by = who.user.id as string;
    // HR admin only: hr_xero_state refuses anyone else.
    const gate = await caller.rpc("hr_xero_state");
    if (gate.error) return json({ error: "Only HR can do this." }, 403);
    const raw = await req.text(); if (raw.length > 20000) return json({ error: "Request too large." }, 413);
    let body: Row; try { body = JSON.parse(raw || "{}"); } catch { return json({ error: "Invalid JSON." }, 400); }
    const action = String(body.action ?? "");
    // the tax file number is taken out of the request once, checked, and handed only to the request to Xero
    const typed = body.taxFileNumber; delete body.taxFileNumber;
    if (typed !== undefined && (typeof typed !== "string" || tfnProblem(typed) || !["add", "update"].includes(action) || (action === "add" && (!Array.isArray(body.profileIds) || body.profileIds.length !== 1)) || (action === "update" && !(Array.isArray(body.fields) && body.fields.includes("tfn"))))) {
      return json({ error: (typeof typed === "string" && tfnProblem(typed)) || "Invalid request.", code: "tfn" }, 400);
    }
    const tfn = typeof typed === "string" ? tfnDigits(typed) : "";
    if (!["sync", "details", "add", "update", "funds", "calendar", "preview", "push", "payrun", "payslips"].includes(action)) return json({ error: "Unknown action." }, 400);
    const ids = Array.isArray(body.profileIds) ? [...new Set(body.profileIds.map(String))] : [];
    if (ids.some((x) => !UUID.test(x)) || (body.profileId !== undefined && !UUID.test(String(body.profileId))) || (body.periodId !== undefined && !UUID.test(String(body.periodId))) || (body.scheduleId !== undefined && !UUID.test(String(body.scheduleId)))) return json({ error: "Invalid request." }, 400);

    const admin = createClient(url, service, { auth: { persistSession: false, autoRefreshToken: false } });
    const db = async (fn: string, args: Row, failed: string) => { const r = await admin.rpc(fn, args); if (r.error) throw new Stop(500, failed); return r.data as Row; };
    const ctx = await db("hr_xero_push_context", {}, "The Xero link could not be read.") as { tenantId?: string; ordinaryRateIds?: string[]; syncedAt?: string } | null;
    const quiet = body.quiet === true, people = async () => { const out: Row[] = []; for (const id of ids.slice(0, 20)) { const x = await db("hr_xero_update_context", { p_profile: id }, "The person could not be read."); if (x?.xeroEmployeeId) out.push(x); } return out; };
    // opening a screen: what was read in the last five minutes is still good
    if (quiet && action === "sync" && body.tenantId === undefined && recent(ctx?.syncedAt)) return json({ ok: true, fresh: true });
    if (quiet && action === "details" && !(await people()).some((x) => !recent(x.detailsAt))) return json({ ok: true, fresh: true });
    if (quiet && action === "preview" && body.periodId) { const h = await db("hr_xero_hours", { p_period: String(body.periodId), p_by: by }, "The hours could not be read."); if (recent(h.readAt) || (h.period as Row).status === "exported") return json({ ok: true, fresh: true, hours: h }); }
    const ordinary = ctx?.ordinaryRateIds ?? [], chosen = Array.isArray(body.fields) ? [...new Set(body.fields.map(String))] : [];
    if (action === "update" && body.profileId && chosen.length && chosen.every((x) => (FIELDS as readonly string[]).includes(x)) && ctx?.tenantId) {
      job.failed = (reason) => db("hr_xero_update_failed", { p_profile: String(body.profileId), p_tenant: ctx.tenantId, p_fields: [...new Set([...(job.left ?? chosen), ...(job.owed ? ["tfn"] : [])])], p_reason: reason, p_by: by }, "not saved");
    }
    let token = "";
    for (let turn = 0; ; turn++) {
      const conn = await admin.from("integration_connections").select("id,connector_id,updated_at,status").eq("connector_id", "xero").order("created_at").limit(1).maybeSingle();
      if (conn.error) return json({ error: "The Xero connection could not be read." }, 500);
      if (!conn.data || conn.data.status === "disabled") return json({ error: "Connect Xero first (Integrations › Connections › Xero).", code: "sign_in" }, 409);
      try { token = (await accessToken(conn.data, (n, a) => admin.rpc(n, a), (n) => rtoEnv(n))).token; break; }
      catch (e) {
        const code = e instanceof Error ? e.message : "";
        // a page asks for several things at once: one request renews the sign-in, the others wait for it and use the new one
        // rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): how long a request waits for another one's renewal; no configurable value.
        const busy = code === "oauth_refresh_busy" || code === "connection_changed"; if (busy && turn < 10) { await new Promise((f) => setTimeout(f, 700)); continue; }
        if (busy || code === "oauth_refresh_unavailable" || code === "credential_store_unavailable" || (e instanceof Error && e.name === "TimeoutError")) return json({ error: "The Xero sign-in could not be renewed just now. Try again in a minute." }, 503);
        return json({ error: code === "oauth_configuration_missing" ? "No Xero app keys are saved yet. Add them in Integrations › Connections › Xero." : "Xero needs to be reconnected (Integrations › Connections › Xero).", code: "sign_in" }, 409);
      }
    }
    if (!token) return json({ error: "Connect Xero first (Integrations › Connections › Xero).", code: "sign_in" }, 409);

    const xero = xeroClient(token);
    // Which organisations this sign-in reaches, and the one in use.
    const listed = await xero.read(null, `${API}/connections`, "organisations") as unknown;
    const orgs = (Array.isArray(listed) ? listed as { tenantId: string; tenantName: string; tenantType: string }[] : []).filter((t) => t.tenantType === "ORGANISATION");
    const current = orgs.find((t) => t.tenantId === ctx?.tenantId);

    if (action === "sync") {
      if (body.tenantId !== undefined && !orgs.some((t) => t.tenantId === body.tenantId)) return json({ error: "That organisation is not in this Xero sign-in." }, 400);
      const org = orgs.find((t) => t.tenantId === body.tenantId) ?? current ?? orgs[0];
      if (!org) return json({ error: "No Xero organisation is connected." }, 409);
      return json({ ok: true, ...(await readAll(xero, org, orgs, token, db)) });
    }
    if (!ctx?.tenantId) return json({ error: "Press Read again in Payroll setup first." }, 409);
    if (!current) return json({ error: "The Xero organisation has changed. Press Read again in Payroll setup first.", code: "organisation_changed" }, 409);
    const org = current;

    if (action === "details") {
      const wanted = (await people()).filter((x) => !quiet || !recent(x.detailsAt)).map((x) => String(x.xeroEmployeeId));
      return json({ ok: true, ...(await readDetails(xero, org.tenantId, ordinary, wanted, db)) });
    }

    if (action === "funds") {
      const usi = text(body.usi).replace(/\s/g, "").toUpperCase(), abn = digits(body.abn);
      // rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): the shape of a USI and an ABN; no configurable value.
      if (!/^[A-Z0-9]{3,20}$/.test(usi) && abn.length !== 11) return json({ error: "Enter the fund's USI, or its 11-digit ABN." }, 400);
      const found = (await xero.read(org.tenantId, `${PAYROLL}/SuperfundProducts?${abn.length === 11 ? `ABN=${abn}` : `USI=${encodeURIComponent(usi)}`}`, "list of super funds"))?.SuperFundProducts as Row[] | undefined;
      return json({ ok: true, products: (found ?? []).map((p) => ({ usi: text(p.USI), abn: digits(p.ABN), name: text(p.ProductName) })).filter((p) => p.usi && p.name).slice(0, 50) });
    }

    if (action === "add" || action === "update") {
      const canAdd = allowed(token, "payroll.employees");
      if (canAdd === false) { await db("hr_xero_access_store", { p_can_add: false }, "The Xero link could not be saved."); return json({ error: SIGN_IN, code: "write_access" }, 409); }
      const isDemo = await demoCompany(xero, org);
      if (isDemo) {
        const who = action === "add" ? ids : [String(body.profileId ?? "")].filter(Boolean);
        if (body.confirmDemo === true) await db("hr_xero_demo_ok", { p_profiles: who, p_by: by }, "The tick could not be saved.");
        else for (const id of who) if (!(await db("hr_xero_update_context", { p_profile: id }, "The person could not be read."))?.demoOk) return json({ error: DEMO, code: "demo" }, 409);
      }
      if (action === "add") {
        if (!ids.length || ids.length > 20) return json({ error: "Choose 1 to 20 people." }, 400);
        // Read Xero again right before creating: whoever is there already is matched or offered, not made twice.
        const employees = await xero.pages(org.tenantId, `${PAYROLL}/Employees`, "Employees", "employees");
        const known = employees.map(employeeRow);
        await db("hr_xero_sync_store", { p: { tenantId: org.tenantId, tenantName: org.tenantName, isDemo, ...(canAdd === null ? {} : { canAdd }), employees: known } }, "The Xero lists could not be saved.");
        const results: Row[] = []; let stopped: Row | null = null;
        for (const id of ids) {
          if (stopped) { results.push({ profileId: id, ...stopped }); continue; }
          const claim = await db("hr_xero_add_claim", { p_profile: id, p_tenant: org.tenantId, p_by: by, p_tfn: !!tfn }, "The person could not be prepared.") as Claim;
          if (claim.outcome !== "send") { results.push(claim); continue; }
          const one = await addOne(xero, org.tenantId, ordinary, id, claim, tfn, by, db);
          if (one.outcome === "added") await addRest(xero, org.tenantId, ordinary, id, one, token, by, db);
          if (one.code === "write_access") await db("hr_xero_access_store", { p_can_add: false }, "The Xero link could not be saved.");
          if (one.stop) stopped = { outcome: one.outcome, reason: one.reason };
          results.push({ profileId: id, name: claim.name, outcome: one.outcome, reason: one.reason, ...(one.checklist ? { checklist: one.checklist } : {}), ...(one.left?.length ? { left: one.left } : {}) });
        }
        return json({ ok: true, results });
      }
      return await update(xero, org.tenantId, ordinary, String(body.profileId ?? ""), chosen, (body.seen && typeof body.seen === "object" ? body.seen : {}) as Record<string, unknown>, tfn, token, job, by, db);
    }

    if (action === "calendar") {
      if (!body.scheduleId) return json({ error: "Choose the pay schedule." }, 400);
      if (allowed(token, "payroll.settings") === false) return json({ error: RECONNECT, code: "reconnect" }, 409);
      const c = await db("hr_xero_calendar_context", { p_schedule: String(body.scheduleId) }, "The pay schedule could not be read.") as { name: string; type: string; startDate: string; paymentDate: string } | null;
      if (!c) return json({ error: "This pay schedule has no pay period to start from." }, 409);
      const read = async () => { const calendars = calendarRows(await xero.read(org.tenantId, `${PAYROLL}/PayrollCalendars`, "payroll calendars")); await db("hr_xero_sync_store", { p: { tenantId: org.tenantId, tenantName: org.tenantName, calendars } }, "The Xero lists could not be saved."); return calendars; };
      // a second click finds it there: the same name is not made twice
      let made = (await read()).find((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase())?.id;
      if (!made) {
        const calendar = { Name: c.name, CalendarType: c.type, StartDate: toXeroDate(c.startDate), PaymentDate: toXeroDate(c.paymentDate) };
        const r = await xero.call(org.tenantId, `${PAYROLL}/PayrollCalendars`, { method: "POST", body: JSON.stringify([calendar]), headers: { "Idempotency-Key": await idempotencyKey("calendar", [org.tenantId, new Date().toISOString().slice(0, 13), JSON.stringify(calendar)]) } });
        if (r.status === 401 || r.status === 403) return json({ error: RECONNECT, code: "reconnect" }, 409);
        if (!r.ok) return json({ error: r.status >= 500 ? "Xero did not say whether it made the calendar. Read Xero again before you retry." : "Xero did not accept the calendar.", details: messages(r.data) }, 502);
        made = (await read()).find((x) => x.name.trim().toLowerCase() === c.name.trim().toLowerCase())?.id;
        if (!made) return json({ error: "Xero answered, but does not show the calendar yet. Read Xero again in a minute." }, 502);
      }
      await db("hr_xero_calendar_made", { p_schedule: String(body.scheduleId), p_calendar: made }, "The calendar is in Xero, but could not be chosen here. Choose it in the list.");
      return json({ ok: true, name: c.name });
    }

    // preview / push
    const period = String(body.periodId ?? "");
    if (!period) return json({ error: "Choose the pay period." }, 400);
    if (action === "payrun" || action === "payslips") {
      if (["payroll.payruns", "payroll.payslip.read"].some((x) => allowed(token, x) === false)) return json({ error: RECONNECT, code: "reconnect" }, 409);
      if (action === "payrun") return json({ ok: true, ...(await payRun(xero, org, period, body.prepare === true, by, db)) });
      const slips = Array.isArray(body.payslipIds) ? [...new Set(body.payslipIds.map(String))] : [];
      if (!slips.length || slips.length > 20 || slips.some((x) => !UUID.test(x))) return json({ error: "Invalid request." }, 400);
      return json({ ok: true, fresh: true, ...(await payslipHours(xero, org.tenantId, slips, await db("hr_xero_hours", { p_period: period, p_by: by }, "The hours could not be read.") as Hours)) });
    }
    const { hours, sheets } = await checked(xero, org, ordinary, period, by, db);
    if (action === "preview") return json({ ok: true, hours });
    if (hours.block?.length || hours.wait) return json({ error: hours.block?.length ? hours.block.join(" ") : hours.wait, hours }, 409);
    const going = (hours.staff ?? []).filter((p) => ["ready", "failed"].includes(p.state) && (!ids.length || ids.includes(p.profileId)));
    const asked = hours.isDemo ? going.filter((p) => !p.demoOk).map((p) => p.profileId) : [];
    if (asked.length && body.confirmDemo !== true) return json({ error: DEMO, code: "demo", hours }, 409);
    if (asked.length) await db("hr_xero_demo_ok", { p_profiles: asked, p_by: by }, "The tick could not be saved.");
    // the approval is the signed-in Admin's own, so the database checks who it is
    const start = await caller.rpc("hr_payroll_start", { p_period: period });
    if (start.error) return json({ error: ["22023", "42501", "P0002"].includes(start.error.code) ? start.error.message : "The hours could not be approved. Nothing was sent.", hours }, 409);
    const started = start.data as { approved: number; waiting: string[] };
    const claim = await db("hr_xero_timesheets_claim", { p_period: period, p_profiles: ids.length ? ids : null, p_tenant: org.tenantId, p_by: by }, "The hours could not be prepared.") as Hours & { error?: string; take?: HoursPerson[] };
    const now = async () => await db("hr_xero_hours", { p_period: period, p_by: by }, "The hours could not be read.") as Hours;
    if (claim.error) return json({ error: claim.error, hours: await now() }, 409);
    if (!claim.take?.length) return json({ ok: true, sent: 0, failed: 0, final: false, ...started, hours: await now() });
    const { results, again, waitSeconds } = await sendAll(xero, org.tenantId, period, claim, claim.take, sheets);
    const done = await db("hr_xero_timesheets_done", { p_period: period, p_tenant: org.tenantId, p_results: results, p_by: by }, "Xero answered, but the result could not be saved. Open this page again in two minutes.");
    const after = done.hours as Hours;
    return json({ ok: true, sent: done.sent, failed: done.failed, final: done.final, ...started, more: !again.length && (after.staff ?? []).some((p) => p.state === "ready" && p.approved && (!ids.length || ids.includes(p.profileId))), ...(again.length ? { again, waitSeconds } : {}), hours: after });
  } catch (e) { return refusal(e); }
}

type Db = (fn: string, args: Row, failed: string) => Promise<Row>;
type Org = { tenantId: string; tenantName: string };
type Hours = Row & { staff?: { profileId: string; name?: string; state: string; approved: boolean; demoOk: boolean; xeroEmployeeId: string | null; setup?: string | null; payBasis?: string; ordinary?: number; overtime?: number; holiday?: number; leave?: { state?: string; hours?: number }[] }[];
  calendar?: { id?: string } | null; payRun?: { id?: string | null; status?: string } | null; payChangePercent?: number; period: { startDate: string; endDate: string; status: string }; block?: string[]; wait?: string | null; isDemo?: boolean;
  earningsRateId: string; overtimeRateId: string | null; holidayRateId?: string | null };

/** Whether the organisation is Xero's demo company; by its name when Xero does not say. */
async function demoCompany(xero: Client, org: Org): Promise<boolean> {
  try {
    const r = await xero.call(org.tenantId, `${API}/api.xro/2.0/Organisation`);
    const said = (r.data?.Organisations as Row[] | undefined)?.[0]?.IsDemoCompany;
    if (r.ok && typeof said === "boolean") return said;
  } catch (e) { if (e instanceof Wait) throw e; }
  return /^demo company/i.test(org.tenantName);
}

/** Xero's type of an ordinary pay item. */
const ORDINARY = "ORDINARYTIMEEARNINGS";
async function readAll(xero: Client, org: Org, orgs: Org[], token: string, db: Db) {
  const employees = await xero.pages(org.tenantId, `${PAYROLL}/Employees`, "Employees", "employees");
  const items = (await xero.read(org.tenantId, `${PAYROLL}/PayItems`, "pay items"))?.PayItems as Row | undefined;
  const calendars = calendarRows(await xero.read(org.tenantId, `${PAYROLL}/PayrollCalendars`, "payroll calendars"));
  const rates = ((items?.EarningsRates as Row[] | undefined) ?? []).map((x) => ({ id: String(x.EarningsRateID ?? ""), name: String(x.Name ?? ""), type: String(x.EarningsType ?? ""), rateType: String(x.RateType ?? ""), current: x.CurrentRecord !== false })).filter((x) => x.id && x.current).map(({ current: _, ...x }) => x);
  // LEAVE-AU: Xero Payroll leave types (matched to the NES leave types by name, or by hand on the Leave page)
  const leaveTypes = ((items?.LeaveTypes as Row[] | undefined) ?? []).map((x) => ({ id: String(x.LeaveTypeID ?? ""), name: String(x.Name ?? ""), isPaid: x.IsPaidLeave !== false, units: String(x.TypeOfUnits ?? "") })).filter((x) => x.id);
  const isDemo = await demoCompany(xero, org), canAdd = allowed(token, "payroll.employees"), named = (list: unknown, key: string) => ((list as Row[] | undefined) ?? []).filter((x) => x.CurrentRecord !== false).map((x) => ({ id: text(x[key]), name: text(x.Name) })).filter((x) => x.id && x.name);
  let superFunds: Row[] | undefined; try { superFunds = (await xero.pages(org.tenantId, `${PAYROLL}/Superfunds`, "SuperFunds", "super funds")).map(fundRow).filter((f) => f.id); } catch (e) { if (e instanceof Wait) throw e; /* the list from before stays */ }
  const stored = await db("hr_xero_sync_store", { p: { tenantId: org.tenantId, tenantName: org.tenantName, organisations: orgs.map((o) => ({ id: o.tenantId, name: o.tenantName })), isDemo, canAdd,
    ...(superFunds ? { superFunds } : {}), deductionTypes: named(items?.DeductionTypes, "DeductionTypeID"), reimbursementTypes: named(items?.ReimbursementTypes, "ReimbursementTypeID"), access: access(token)?.filter((s) => s.startsWith("payroll.")) ?? null,
    rates, calendars, leaveTypes, employees: employees.map(employeeRow) } }, "The Xero lists could not be saved.");
  const { readDetails: next, ...counts } = stored as Row & { readDetails?: string[] };
  return { tenantName: org.tenantName, ...counts, rates: rates.length, calendars: calendars.length, leaveTypes: leaveTypes.length, ...(await readDetails(xero, org.tenantId, rates.filter((r) => r.type === ORDINARY).map((r) => r.id), next ?? [], db)) };
}

/** Address and job title are only in the answer for one employee, so matched people are read one by one, four at a time. */
async function readDetails(xero: Client, tenant: string, ordinary: readonly string[], ids: string[], db: Db): Promise<{ detailsRead: number; waitSeconds?: number }> {
  const got: Row[] = []; let waitSeconds: number | undefined;
  for (let i = 0; i < ids.length && waitSeconds === undefined; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async (id) => {
      try {
        const e = ((await xero.call(tenant, `${PAYROLL}/Employees/${encodeURIComponent(id)}`)).data?.Employees as Row[] | undefined)?.[0];
        if (e) got.push({ id, status: e.Status, payrollCalendarId: e.PayrollCalendarID, details: detailsOf(e, ordinary) });
      } catch (e) { if (e instanceof Wait) waitSeconds = e.seconds; }
    }));
  }
  if (got.length) await db("hr_xero_details_store", { p: got }, "The Xero details could not be saved.");
  return { detailsRead: got.length, ...(waitSeconds === undefined ? {} : { waitSeconds }) };
}

type Claim = Row & { details?: XeroDetails; /** In full, for the request to Xero only. */ bank?: BankHere | null };
/** "sent": Xero took it and does not show it back. */
export interface Arrived { label: string; state: "arrived" | "blank" | "other" | "sent"; field?: string }
/** After adding somebody: which of the details that were sent Xero shows, and which are still blank there. */
export function arrived(sent: XeroDetails, got: XeroDetails, calendar: { sent: string; got: string }, bank?: BankHere | null, tfn?: { answer: Tfn; taken: boolean }): Arrived[] {
  const row = (label: string, value: unknown, same = true): Arrived => ({ label, state: !value ? "blank" : same ? "arrived" : "other" }), p = got.pay, mine = sent.pay;
  return [row("Name", got.firstName && got.lastName), row("Email", got.email), row("Phone", got.phone), row("Date of birth", got.dateOfBirth, got.dateOfBirth === sent.dateOfBirth), row("Address", got.address.line1), row("Start date", got.startDate, got.startDate === sent.startDate),
    row("Job title", got.jobTitle), row("Payroll calendar", calendar.got, calendar.got === calendar.sent), row("Ordinary pay item", got.ordinaryRateId, got.ordinaryRateId === sent.ordinaryRateId),
    row("Pay", p?.kind, !!mine && p?.kind === mine.kind && Number(p.amount) === Number(mine.amount) && (p.kind !== "salary" || Number(p.hoursWeek) === Number(mine.hoursWeek))), row("Employment type", got.employmentType), row("Income type", got.incomeType),
    ...(bank && got.bank ? [{ ...row("Bank account", got.bank.count, sameBank(got.bank, bank)), field: "bank" }] : []), ...(sent.tax && got.tax ? [{ ...row("Tax details", got.tax.jobType, sameTax(got.tax, sent.tax)), field: "tax" }] : []),
    ...(tfn && got.tax ? [{ label: tfn.answer.number ? "Tax file number" : "Why there is no tax file number", field: "tfn", state: got.tax.tfn === (tfn.answer.number ? "number" : tfn.answer.reason) ? "arrived" as const : got.tax.tfn ? "other" as const : tfn.taken && tfn.answer.number ? "sent" as const : "blank" as const }] : [])];
}

const PART: Record<string, string> = { bank: "bank account", tax: "tax details", tfn: "tax file number", super: "super", extras: "regular extras" }, listed = (parts: string[]) => parts.map((p) => PART[p]).join(" and ");
type Added = { outcome: string; reason: string; stop?: boolean; code?: string; checklist?: Arrived[]; left?: string[]; /** Why the parts in `left` are not in Xero. */ why?: string };
async function addOne(xero: Client, tenant: string, ordinary: readonly string[], profile: string, claim: Claim, number: string, by: string, db: Db): Promise<Added> {
  let d = claim.details!, note = ""; const bank = claim.bank ?? null, must = !!d.tax?.numberRequired, answer: Tfn = number ? { number } : { reason: must ? "" : d.tax?.tfnReason }, secrets = [number, bank?.bsb ?? "", bank?.accountNumber ?? ""], once = number ? crypto.randomUUID() : "";
  const send = { bank: !!bank, tax: !!d.tax, tfn: !!(answer.number || answer.reason) }, refused: string[] = [], why: string[] = [];
  const post = async () => { const employee = { ...employeeBody(d), ...(send.bank ? { BankAccounts: bankBody(bank!) } : {}), ...(send.tax || send.tfn ? { TaxDeclaration: taxBody({}, send.tax ? d.tax! : null, send.tfn ? answer : null) } : {}), PayrollCalendarID: claim.payrollCalendarId };
    return await xero.call(tenant, `${PAYROLL}/Employees`, { method: "POST", body: JSON.stringify([employee]), headers: { "Idempotency-Key": await idempotencyKey("employee", [tenant, profile, forKey(employee), ...(once ? [once] : [])]) } }); };
  const release = () => db("hr_xero_add_finish", { p_profile: profile, p_tenant: tenant, p_xero_id: null, p_details: null, p_by: by }, "The person could not be released.");
  // rule-policy: business hrms.tfn_required PAYROLL-ADDRESS-TFN (owner 2026-12-29): no employee without a tax file number; the database says whether the rule is on
  if (must && !number) { await release(); return { outcome: "missing", reason: "Tax file number needed." }; }
  const noNumber = (data: Row | null) => must && messages(data, secrets).some((m) => TFN_WORDS.test(m));
  try {
    let r = await post();
    // each time Xero names a part it does not take, the person is added without that part rather than not at all, and the admin is told
    for (let again = true; r.status === 400 && again && !noNumber(r.data);) {
      const said = messages(r.data, secrets), names = (what: RegExp) => said.some((m) => what.test(m)); again = false;
      const drop = (part: "bank" | "tax" | "tfn", what: RegExp) => { if (!send[part] || (part === "tfn" && must) || !names(what)) return false; send[part] = false; refused.push(part); why.push(...said.filter((m) => what.test(m) && !why.includes(m))); again = true; return true; };
      // the income type decides the tax, so Xero may want payroll to choose it
      // rule-policy: technical xero-employment-details 2026-12-28 owner (XERO-EMPLOYMENT-DETAILS): what Xero needs to accept hours; the rules are in fixedRules.ts; no configurable value.
      if ((d.incomeType || d.employmentType) && names(/income\s*type|employment\s*type|country\s*of\s*residence/i)) { d = { ...d, incomeType: "", employmentType: "" }; note += " Payroll chooses the income type in Xero."; again = true; }
      // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): the person is added without the pay rather than not at all, and the admin is told; the rules are in fixedRules.ts; no configurable value.
      if (sendable(d) && names(/pay\s*template|earnings\s*line|rate\s*per\s*unit|annual\s*salary|calculation\s*type|number\s*of\s*units/i)) { d = { ...d, pay: undefined }; note += " Xero did not take the pay: payroll enters it in their pay template."; again = true; }
      // rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): the person is kept without the part Xero refuses; the rules are in fixedRules.ts; no configurable value.
      drop("bank", /bank|\bbsb\b|account\s*(name|number)|statement\s*text/i);
      if (!drop("tfn", TFN_WORDS) && !again && !drop("tax", TAX_WORDS)) drop("tfn", TAX_WORDS);
      if (again) r = await post();
    }
    const made = (r.data?.Employees as Row[] | undefined)?.[0], id = text(made?.EmployeeID);
    if (r.ok && id && id !== NO_ID) {
      let saved = false; const took = send.tfn && !!number, t = d.tax;
      const kept: XeroDetails = { ...d, pay: sendable(d) ? d.pay : { kind: "", amount: "", hoursWeek: "" }, bank: { count: send.bank ? 1 : 0, split: false, bsb: send.bank ? bank!.bsb : "", number: send.bank ? bank!.accountNumber : "" },
        tax: { residency: send.tax && !t!.whm ? t!.residency : "", threshold: send.tax && !t!.whm ? t!.threshold : "", loan: send.tax ? t!.loan : "", jobType: send.tax ? t!.jobType : "", tfn: took ? "number" : send.tfn ? answer.reason : "" },
        calendarId: text(claim.payrollCalendarId), super: { memberships: [], lines: 0, lineId: "" }, extras: [] };
      for (let tries = 0; tries < 2 && !saved; tries++) {
        try { saved = !!(await db("hr_xero_add_finish", { p_profile: profile, p_tenant: tenant, p_xero_id: id, p_details: kept, p_by: by, p_tfn: took }, "not saved")); } catch { /* once more, then the next read of Xero finds it */ }
      }
      if (!saved) return { outcome: "added_not_saved", reason: "Added to Xero, but the match was not saved here. Open HR › Payroll again: it will be found." };
      const checklist = await readBack(xero, tenant, ordinary, id, claim, db, { answer, taken: send.tfn });
      // what Xero refused, and what it took but shows blank or different
      const left = [...refused, ...(checklist ?? []).filter((c) => c.field && !refused.includes(c.field) && (c.state === "blank" || c.state === "other")).map((c) => c.field!)];
      const said = left.length ? `Xero did not take the ${listed(left)}.${why.length ? ` ${why.join(" ")}` : ""}` : ""; if (said) note += ` ${said}`;
      return { outcome: "added", reason: `Added to Xero and matched.${note}`, checklist, left, why: said };
    }
    if (r.status === 401 || r.status === 403) { await release(); return { outcome: "refused", reason: SIGN_IN, stop: true, code: "write_access" }; }
    if (r.status >= 500 || r.ok) return { outcome: "unknown", reason: "Xero did not say whether it worked. Open HR › Payroll again in two minutes." };
    await release();
    return { outcome: "refused", reason: `${noNumber(r.data) ? "Xero did not take the tax file number, so they were not added. " : ""}${messages(r.data, secrets).join(" ") || "Xero did not accept these details."}` };
  } catch (e) {
    if (e instanceof Wait) { await release(); return { outcome: "waiting", reason: `Not sent: ${waitText(e)}`, stop: true }; }
    if (e instanceof Stop) throw e;
    return { outcome: "unknown", reason: "Xero did not answer. Open HR › Payroll again in two minutes." };
  }
}

/** Super and the regular extras of somebody just added: their membership and pay template exist only now. What did not reach Xero, with the reason, stays on their record. */
async function addRest(xero: Client, tenant: string, ordinary: readonly string[], profile: string, one: Added, token: string, by: string, db: Db): Promise<void> {
  const failed = (fields: string[], reason: string) => db("hr_xero_update_failed", { p_profile: profile, p_tenant: tenant, p_fields: fields, p_reason: reason, p_by: by }, "not saved");
  let left = one.left ?? [], why = one.why ?? "";
  try {
    const rows = ((await db("hr_xero_update_context", { p_profile: profile }, "The person could not be read."))?.compare as Compared[] | undefined ?? []).filter((c) => ["super", "extras"].includes(c.field) && c.here && c.state !== "same"), fields = rows.map((c) => c.field);
    if (fields.length) {
      let res: Response; try { res = await update(xero, tenant, ordinary, profile, fields, Object.fromEntries(rows.map((c) => [c.field, c.there])), "", token, {}, by, db); } catch (e) { res = refusal(e); }
      const said = await res.json() as { error?: string; details?: string[]; left?: string[] };
      if (res.status >= 400) { const text = [said.error, ...(said.details ?? [])].filter(Boolean).join(" "), rest = said.left ?? fields; left = [...left, ...rest]; why = [why, `Not in Xero yet: ${listed(rest)}. ${text}`].filter(Boolean).join(" "); one.reason += ` Not in Xero yet: ${listed(rest)}. ${text}`; }
    }
    if (left.length) await failed(left, why);
  } catch { /* the answer says it too */ }
  one.left = left;
}

/** The new employee as Xero has them now, stored and compared with what was sent; undefined when Xero did not answer. */
async function readBack(xero: Client, tenant: string, ordinary: readonly string[], id: string, claim: Claim, db: Db, tfn: { answer: Tfn; taken: boolean }): Promise<Arrived[] | undefined> {
  try {
    const r = await xero.call(tenant, `${PAYROLL}/Employees/${encodeURIComponent(id)}`), e = r.ok ? (r.data?.Employees as Row[] | undefined)?.[0] : undefined;
    if (!e) return undefined;
    const got = detailsOf(e, ordinary);
    await db("hr_xero_details_store", { p: [{ id, status: e.Status, payrollCalendarId: e.PayrollCalendarID, details: got }] }, "not saved");
    return arrived(claim.details!, got, { sent: text(claim.payrollCalendarId), got: text(e.PayrollCalendarID) }, claim.bank, tfn.answer.number || tfn.answer.reason ? tfn : undefined);
  } catch { return undefined; }
}

type Compared = { field: string; label: string; here: string; there: string; state: string; send: boolean; note: string };
async function update(xero: Client, tenant: string, ordinary: readonly string[], profile: string, chosen: string[], seen: Record<string, unknown>, number: string, token: string, job: Job, by: string, db: Db): Promise<Response> {
  const fields = FIELDS.filter((f) => chosen.includes(f));
  if (!profile || !fields.length || fields.length !== chosen.length) return json({ error: "Choose what to update." }, 400);
  type Person = (Row & { xeroEmployeeId?: string; details: XeroDetails; missing: string[]; compare?: Compared[]; pending?: { fields: string[]; reason: string } | null }) | null;
  const context = () => db("hr_xero_update_context", { p_profile: profile }, "The person could not be read.") as Promise<Person>;
  const before = await context();
  if (!before?.xeroEmployeeId) return json({ error: "Match this person to a Xero employee first." }, 409);
  if (fields.includes("address") && before.missing.some((m) => m.startsWith("Home address"))) return json({ error: "The address needs a street, suburb, Australian state and 4-digit postcode first." }, 409);
  const must = !!before.details.tax?.numberRequired, answer: Tfn = number ? { number } : { reason: must ? "" : before.details.tax?.tfnReason };
  if (fields.includes("tfn") && !answer.number && !answer.reason) return json({ error: must ? "Type the tax file number." : "Type the tax file number again, or choose why there is none." }, 409);
  if (!fields.includes("tfn") && before.pending?.fields.includes("tfn") && !answer.reason) job.owed = before.pending.reason || "Xero did not take the tax file number.";
  // one update at a time: a second click, or a second admin, sends nothing
  const claim = await db("hr_xero_update_claim", { p_profile: profile, p_tenant: tenant, p_fields: [...fields], p_by: by }, "The update could not be prepared.");
  if (claim.outcome !== "send") return json({ error: claim.reason, code: claim.outcome }, 409);
  const id = before.xeroEmployeeId, path = `${PAYROLL}/Employees/${encodeURIComponent(id)}`;
  const now = await xero.call(tenant, path), theirs = (now.data?.Employees as Row[] | undefined)?.[0];
  if (now.status === 404 || (now.ok && (!theirs || theirs.Status === "TERMINATED"))) return json({ error: "This employee has left or is gone in Xero. Press Read again in Payroll setup, then match again." }, 409);
  if (!now.ok || !theirs) return json({ error: "Xero employees could not be read." }, 502);
  const store = (e: Row) => db("hr_xero_details_store", { p: [{ id, status: e.Status, payrollCalendarId: e.PayrollCalendarID, details: detailsOf(e, ordinary) }] }, "The Xero details could not be saved.");
  await store(theirs);
  const was = detailsOf(theirs, ordinary), person = await context();
  if (person?.xeroEmployeeId !== id) return json({ error: "The match changed meanwhile. Look at the person again." }, 409);
  const rows = new Map((person.compare ?? []).map((c) => [c.field, c]));
  // what Xero has already needs no request; payroll's own choices are only filled in when they are blank
  // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): what is sent, and what stops it; the rules are in fixedRules.ts; no configurable value.
  let mine = fields.filter((f) => (f === "tfn" && number) || (PAYROLL_OWN.includes(f) ? rows.get(f)?.state === "missing_there" : rows.get(f)?.state !== "same"));
  // the admin decided on what the screen showed: another value in Xero now is shown first
  for (const f of mine) {
    const c = rows.get(f); if (!c || !(f in seen) && !["pay", "bank", "tax", "super", "extras"].includes(f)) continue;
    if (seen[f] !== c.there) return json({ error: `${c.label} changed in Xero after you looked. Xero now: ${c.there || "blank"}. Nothing was changed in Xero.`, code: "changed", field: f, there: c.there }, 409);
  }
  const pay = mine.includes("pay") ? rows.get("pay") : undefined;
  if (mine.includes("pay") && (!pay?.send || !was.pay || !sendable({ ...person.details, ordinaryRateId: was.ordinaryRateId || person.details.ordinaryRateId, pay: { ...person.details.pay!, payable: true } }))) {
    return json({ error: pay?.note ? `${pay.note}. Nothing was changed in Xero.` : "Xero did not show their pay, so payroll changes it in Xero.", code: "payroll" }, 409);
  }
  // rule-policy: technical xero-bank-tax 2026-12-28 owner (XERO-BANK-TAX): several accounts, special tax scales and working holiday makers are payroll's; the rules are in fixedRules.ts; no configurable value.
  for (const f of mine) {
    const c = rows.get(f); if (!["bank", "tax", "tfn", "super", "extras"].includes(f) || (f === "tfn" && number) || c?.send) continue;
    return json({ error: c?.note ? `${c.note}. Nothing was changed in Xero.` : `The ${PART[f]} ${f === "extras" ? "are" : "is"} not complete in Skyline yet. Nothing was changed in Xero.`, code: "payroll" }, 409);
  }
  const bank = mine.includes("bank") ? claim.bank as BankHere | null : null, tax = mine.includes("tax") ? person.details.tax! : null, tfn = mine.includes("tfn") ? answer : null, secrets = [number, bank?.bsb ?? "", bank?.accountNumber ?? ""];
  if (mine.includes("bank") && (!bank || bank.accountName.length > 32)) return json({ error: bank ? "Xero takes an account name of up to 32 characters. Shorten it under Bank details first." : "Add the bank details first." }, 409);
  // super and extras: what Skyline has, and the fund in Xero. A fund that Xero does not take holds back only the super.
  // rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): only lines Skyline added change, and one super guarantee line is added when there is none; the rules are in fixedRules.ts; no configurable value.
  const own = mine.includes("super") || mine.includes("extras") ? await db("hr_xero_super_context", { p_profile: profile }, "The super details could not be read.") as unknown as SuperHere : null;
  let fund = "", held: { reason: string; code: string; status: number } | null = null, accounts: Row = {}; secrets.push(own?.fundBsb ?? "", own?.fundAccount ?? "");
  const hold = (e: unknown) => { const code = e instanceof Stop ? String(e.extra.code ?? "") : ""; held = { reason: e instanceof Stop ? [e.message, ...((e.extra.details as string[] | undefined) ?? [])].join(" ") : "Xero did not say whether it took the super. Retry reads Xero first, so nothing is changed twice.", code, status: e instanceof Stop ? e.status : 502 }; mine = mine.filter((f) => f !== "super"); };
  if (mine.includes("super")) {
    try { const f = await fundInXero(xero, tenant, own!, token, secrets); fund = f.id; await db("hr_xero_lines_store", { p_profile: profile, p: { fund: f } }, "The super fund could not be saved."); accounts = await superAccounts(xero, tenant); }
    catch (e) { if (e instanceof Wait) throw e; hold(e); }
  }
  const notYet = () => { job.left = ["super"]; return json({ error: held!.reason, ...(held!.code ? { code: held!.code } : {}), left: ["super"], updated: mine.length }, held!.status); };
  if (!mine.length && held) return notYet();
  if (!mine.length) { await db("hr_xero_update_finish", { p_profile: profile, p_fields: [], p_details: was, p_by: by }, "The result could not be saved."); return json({ ok: true, updated: 0, already: true }); }
  // Xero needs the names and the date of birth in every request: its own values, unless ours were chosen
  // rule-policy: technical xero-pay-sync 2026-12-28 owner (XERO-PAY-SYNC): only the ordinary pay line changes, on the pay item payroll chose when it chose one; the rules are in fixedRules.ts; no configurable value.
  const member = (e: Row) => memberships(e).find((m) => m.SuperFundID === fund && text(m.EmployeeNumber).toLowerCase() === own!.member.toLowerCase()), joined = fund ? text(member(theirs)?.SuperMembershipID) : "";
  let template = pay ? payTemplateWith(theirs, ordinary, was.ordinaryRateId || person.details.ordinaryRateId!, person.details.pay!) : templateOf(theirs);
  const extra = mine.includes("extras") ? templateWithExtras(template, own!.extras) : null; if (extra) template = extra.template;
  if (joined) template = templateWithSuper(template, joined, own!.lineId, accounts);
  const employee = { ...employeeBody(was, ["firstName", "lastName", "dateOfBirth"]), ...employeeBody(person.details, mine.filter((f) => f !== "pay")),
    ...(pay || extra || joined ? { PayTemplate: template } : {}), ...(fund && !joined ? { SuperMemberships: [...memberships(theirs), { SuperFundID: fund, EmployeeNumber: own!.member }] } : {}),
    ...(bank ? { BankAccounts: bankBody(bank, (theirs.BankAccounts as Row[] | undefined)?.[0]) } : {}), ...(tax || tfn ? { TaxDeclaration: taxBody((theirs.TaxDeclaration ?? {}) as Row, tax, tfn) } : {}), EmployeeID: id };
  let r: Awaited<ReturnType<Client["call"]>>;
  try { r = await xero.call(tenant, path, { method: "POST", body: JSON.stringify([employee]), headers: { "Idempotency-Key": await idempotencyKey("update", [tenant, String(theirs.UpdatedDateUTC ?? ""), String(claim.attempt ?? 0), forKey(employee), ...(number ? [crypto.randomUUID()] : [])]) } }); }
  catch (e) { if (e instanceof Wait) throw e; throw new Stop(502, "Xero did not say whether it worked. Retry reads Xero first, so nothing is changed twice."); }
  if (r.status === 401 || r.status === 403) { await db("hr_xero_access_store", { p_can_add: false }, "The Xero link could not be saved."); return json({ error: SIGN_IN, code: "write_access" }, 409); }
  if (r.status >= 500) return json({ error: "Xero did not say whether it worked. Retry reads Xero first, so nothing is changed twice." }, 502);
  if (!r.ok) {
    const said = messages(r.data, secrets);
    if (said.some((m) => /pay\s*-?\s*run/i.test(m))) return json({ error: "They are in a draft pay run, and Xero locks these details until it is gone. Delete the draft in Xero, press Retry, then prepare the pay run again.", code: "pay_run" }, 409);
    return json({ error: "Xero did not accept the change.", details: said }, 502);
  }
  // read back: what Xero has now is what is shown
  let after: Row | undefined;
  try { const g = await xero.call(tenant, path); after = g.ok ? (g.data?.Employees as Row[] | undefined)?.[0] : undefined; } catch { /* below */ }
  if (pay) {
    const got = after ? payOf(after, ordinary) : undefined, want = person.details.pay!;
    if (!got) return json({ error: "Xero took the change, but could not be read back. Retry reads Xero first, so nothing is changed twice." }, 502);
    if (got.kind !== want.kind || Number(got.amount) !== Number(want.amount) || (want.kind === "salary" && Number(got.hoursWeek) !== Number(want.hoursWeek))) { await store(after!); return json({ error: "Xero answered, but still has other pay. Payroll checks it in Xero." }, 502); }
  }
  let lost = false;
  if ((extra || fund) && !after) return json({ error: "Xero took the change, but could not be read back. Retry reads Xero first, so nothing is changed twice." }, 502);
  if (extra) {
    const got = extrasOf(after!, ordinary) ?? [], at = (x: XeroExtra) => got.find((g) => g.kind === x.kind && g.id === x.id);
    if (extra.made.some((x) => at(x)?.count !== 1 || Number(at(x)?.amount) !== Number(x.amount)) || extra.gone.some((x) => at(x))) { await store(after!); return json({ error: "Xero answered, but does not show the new regular extras. Payroll checks them in Xero." }, 502); }
    const id = (x: XeroExtra) => ({ kind: x.kind, id: x.id });
    await db("hr_xero_lines_store", { p_profile: profile, p: { made: extra.made.map(id), gone: extra.gone.map(id) } }, "Xero was updated, but the result could not be saved here. Press Retry.");
  }
  if (fund) {
    try { after = await superLine(xero, tenant, path, after!, text(member(after!)?.SuperMembershipID), own!.lineId, accounts, employeeBody(was, ["firstName", "lastName", "dateOfBirth"]), id, secrets, String(claim.attempt ?? 0));
      await db("hr_xero_lines_store", { p_profile: profile, p: listOf(theirs, "SuperLines").some((l) => guarantee(l) && l.SuperMembershipID === member(after!)?.SuperMembershipID) ? {} : { membershipId: text(member(after)?.SuperMembershipID) } }, "Xero took the super, but the result could not be saved here. Press Retry."); }
    catch (e) { if (e instanceof Wait) held = { reason: waitText(e), code: "wait", status: 429 }; else hold(e); mine = mine.filter((f) => f !== "super"); }
  }
  if (bank || tax || tfn) {
    if (!after) return json({ error: "Xero took the change, but could not be read back. Retry reads Xero first, so nothing is changed twice." }, 502);
    const b = bankOf(after), t = taxOf(after), wrong = [...(bank && !sameBank(b, bank) ? ["bank"] : []), ...(tax && !sameTax(t, tax) ? ["tax"] : []), ...(tfn && t.tfn !== (tfn.number ? "number" : tfn.reason) && !(tfn.number && !t.tfn) ? ["tfn"] : [])];
    if (wrong.length) { await store(after); return json({ error: `Xero answered, but does not show the new ${listed(wrong)}. Payroll checks it in Xero.` }, 502); }
    lost = !tfn && was.tax?.tfn === "number" && t.tfn !== "number";
  }
  const sent = Object.fromEntries(mine.filter((f) => !["pay", "bank", "tax", "tfn", "super", "extras"].includes(f)).map((f) => (f === "ordinaryRate" ? ["ordinaryRateId", person.details.ordinaryRateId] : f === "calendar" ? ["calendarId", person.details.calendarId] : [f, person.details[f as keyof XeroDetails]])));
  await db("hr_xero_update_finish", { p_profile: profile, p_fields: [...mine], p_details: after ? detailsOf(after, ordinary) : { ...was, ...sent }, p_by: by, p_tfn: !!tfn?.number }, "Xero was updated, but the result could not be saved here. Open HR › Payroll again.");
  // Xero had a tax file number before and does not show one now: said at once, since only a person can type it again
  if (lost) { job.left = held ? ["tfn", "super"] : ["tfn"]; return json({ error: "Xero took the tax details, but no longer shows a tax file number. Type it again in the Payroll form.", code: "tfn_lost" }, 502); }
  if (held) return notYet();
  if (job.owed && was.tax?.tfn !== "number") { try { await db("hr_xero_update_failed", { p_profile: profile, p_tenant: tenant, p_fields: ["tfn"], p_reason: job.owed, p_by: by }, "not saved"); } catch { /* the rest is updated */ } }
  return json({ ok: true, updated: mine.length });
}

/** The fund in Xero, added when Xero does not have it yet. */
async function fundInXero(xero: Client, tenant: string, s: SuperHere, token: string, secrets: string[]): Promise<ReturnType<typeof fundRow>> {
  const has = findFund(await xero.pages(tenant, `${PAYROLL}/Superfunds`, "SuperFunds", "super funds"), s);
  if (has) return fundRow(has);
  if (s.choice === "default") throw new Stop(409, "The organisation's default super fund is no longer in Xero. Choose it again in Payroll setup.");
  if (s.choice === "own" && !s.usi) throw new Stop(409, "Their super fund is no longer in Xero. Choose it again.");
  if (allowed(token, "payroll.settings") === false) throw new Stop(409, `Their super fund is not in Xero yet. ${RECONNECT}`, { code: "reconnect" });
  const fund: Row = s.choice === "smsf" ? { Type: "SMSF", Name: s.fundName, ABN: s.fundAbn, BSB: s.fundBsb, AccountNumber: s.fundAccount, AccountName: s.accountName, ElectronicServiceAddress: s.serviceAddress }
    : { Type: "REGULATED", USI: s.usi, Name: s.fundName, ...(s.fundAbn ? { ABN: s.fundAbn } : {}) };
  const r = await xero.call(tenant, `${PAYROLL}/Superfunds`, { method: "POST", body: JSON.stringify([fund]), headers: { "Idempotency-Key": await idempotencyKey("fund", [tenant, new Date().toISOString().slice(0, 13), JSON.stringify(fund)]) } });
  if (r.status === 401 || r.status === 403) throw new Stop(409, `Their super fund is not in Xero yet. ${RECONNECT}`, { code: "reconnect" });
  const made = (r.data?.SuperFunds as Row[] | undefined)?.[0], id = text(made?.SuperFundID);
  if (r.ok && id && id !== NO_ID) return { ...fundRow({ ...fund, ...made }), id };
  if (r.status >= 500 || r.ok) throw new Stop(502, "Xero did not say whether it took the super fund. Retry reads Xero first, so nothing is added twice.");
  throw new Stop(502, "Xero did not accept the super fund.", { details: messages(r.data, secrets) });
}
/** The accounts payroll uses for super, for a new super line; none when Xero does not say. */
async function superAccounts(xero: Client, tenant: string): Promise<Row> {
  try {
    const list = ((await xero.call(tenant, `${PAYROLL}/Settings`)).data?.Settings as Row | undefined)?.Accounts as Row[] | undefined, code = (type: string) => text(list?.find((a) => a.Type === type)?.Code), expense = code("SUPERANNUATIONEXPENSE"), liability = code("SUPERANNUATIONLIABILITY");
    return { ...(expense ? { ExpenseAccountCode: expense } : {}), ...(liability ? { LiabilityAccountCode: liability } : {}) };
  } catch (e) { if (e instanceof Wait) throw e; return {}; }
}
/** One super guarantee line on their membership; a second request only when the membership is new. The employee as Xero has them afterwards. */
async function superLine(xero: Client, tenant: string, path: string, now: Row, membership: string, mine: string, accounts: Row, names: Row, id: string, secrets: string[], attempt: string): Promise<Row> {
  if (!membership) throw new Stop(502, "Xero answered, but does not show the super membership.");
  const on = (e: Row) => { const l = listOf(e, "SuperLines").filter(guarantee); return l.length === 1 && l[0].SuperMembershipID === membership; };
  if (on(now)) return now;
  const body = { ...names, PayTemplate: templateWithSuper(templateOf(now), membership, mine, accounts), EmployeeID: id };
  const r = await xero.call(tenant, path, { method: "POST", body: JSON.stringify([body]), headers: { "Idempotency-Key": await idempotencyKey("super", [tenant, String(now.UpdatedDateUTC ?? ""), attempt, JSON.stringify(body)]) } });
  if (r.status >= 500) throw new Stop(502, "Xero has the super fund, but did not say whether it took the super guarantee line. Retry reads Xero first.");
  if (!r.ok) throw new Stop(502, "Xero has the super fund, but did not accept the super guarantee line.", { details: messages(r.data, secrets) });
  const g = await xero.call(tenant, path), after = g.ok ? (g.data?.Employees as Row[] | undefined)?.[0] : undefined;
  if (!after || !on(after)) throw new Stop(502, "Xero answered, but does not show the super guarantee line. Payroll checks it in Xero.");
  return after;
}

const listTimesheets = (xero: Client, tenant: string, from: string) => xero.pages(tenant, `${PAYROLL}/Timesheets`, "Timesheets", "timesheets", { "If-Modified-Since": new Date(Date.parse(`${from}T00:00:00Z`) - 60 * 864e5).toISOString() });
/** The hours of a period after looking at what Xero has now: its calendars, the timesheets that touch these dates, and the leave applications. */
async function checked(xero: Client, org: Org, ordinary: readonly string[], period: string, by: string, db: Db): Promise<{ hours: Hours; sheets: Row[] }> {
  const read = async () => await db("hr_xero_hours", { p_period: period, p_by: by }, "The hours could not be read.") as Hours;
  const first = await read();
  if (first.period.status === "exported") return { hours: first, sheets: [] };
  const { startDate, endDate } = first.period;
  const calendars = calendarRows(await xero.read(org.tenantId, `${PAYROLL}/PayrollCalendars`, "payroll calendars"));
  await db("hr_xero_sync_store", { p: { tenantId: org.tenantId, tenantName: org.tenantName, calendars } }, "The Xero lists could not be saved.");
  const sheets = await listTimesheets(xero, org.tenantId, startDate);
  const found = sheets.map((t) => ({ xeroEmployeeId: text(t.EmployeeID), timesheetId: text(t.TimesheetID), status: text(t.Status), from: xeroDate(t.StartDate) ?? "", to: xeroDate(t.EndDate) ?? "", hours: hoursOf(t) }))
    .filter((t) => t.xeroEmployeeId && t.from <= endDate && t.to >= startDate);
  const leave = (await xero.pages(org.tenantId, `${PAYROLL}/LeaveApplications`, "LeaveApplications", "leave")).map(leaveOf).filter((l) => l.applicationId && l.xeroEmployeeId);
  await db("hr_xero_timesheets_seen", { p_period: period, p_tenant: org.tenantId, p_found: found }, "The Xero timesheets could not be saved.");
  await db("hr_xero_leave_seen", { p_period: period, p_tenant: org.tenantId, p_found: leave }, "The Xero leave could not be saved.");
  // people without an ordinary pay item when Xero was last read, or never read: payroll may have set it by hand since
  const next = await read(), again = (next.staff ?? []).filter((p) => p.setup && p.xeroEmployeeId).map((p) => p.xeroEmployeeId as string).slice(0, 40);
  if (!again.length) return { hours: next, sheets };
  await readDetails(xero, org.tenantId, ordinary, again, db);
  return { hours: await read(), sheets };
}

const NO_ANSWER = "Xero did not answer.", REFUSED = "Not sent: Xero refused access. Reconnect Xero, then retry.";
/** Timesheets and leave, person by person. What Xero refuses stays with that person; a refused sign-in or Xero's limit stops the rest, who can be sent again. */
async function sendAll(xero: Client, tenant: string, period: string, claim: Hours, take: HoursPerson[], sheets: Row[]): Promise<{ results: Row[]; again: string[]; waitSeconds?: number }> {
  const results: Row[] = [], again = new Set<string>(); let stop = "", waitSeconds: number | undefined;
  const failed = (e: unknown): { status: string; error: string } => {
    if (e instanceof Wait) { stop = `Not sent: ${waitText(e)}`; if (!e.daily) waitSeconds = e.seconds; return { status: "failed", error: stop }; }
    if (e instanceof Stop) { if (e.status === 401) stop = e.message; return { status: "failed", error: [e.message, ...((e.extra.details as string[] | undefined) ?? [])].join(" ") }; }
    return { status: "unknown", error: NO_ANSWER };
  };
  /** One request to Xero: the answer, or why not. No answer is not a refusal: Xero is read first next time. */
  const post = async (path: string, body: unknown, key: string | null, said: string) => {
    const r = await xero.call(tenant, path, { method: "POST", body: JSON.stringify(body), headers: key ? { "Idempotency-Key": key } : {} });
    if (r.status === 401 || r.status === 403) throw new Stop(401, REFUSED);
    if (r.status >= 500) throw new Error("no answer");
    if (!r.ok) throw new Stop(409, messages(r.data).join(" ") || said);
    return r.data;
  };
  for (const p of take) {
    const base = { profileId: p.profileId };
    if (p.send) {
      if (stop) { results.push({ ...base, status: "failed", error: stop }); if (waitSeconds) again.add(p.profileId); }
      else {
        const timesheet = timesheetBody(p, claim.period.startDate, claim.period.endDate, claim.earningsRateId, claim.overtimeRateId, claim.holidayRateId ?? undefined);
        let id = p.timesheetId ?? "";
        try {
          if (id) {
            const theirs = sheets.find((t) => text(t.TimesheetID) === id);
            if (theirs && !sameTimesheet(theirs, timesheet)) throw new Stop(409, "The draft in Xero has the same total, but other days or pay items. Delete it in Xero to send the hours of Skyline.");
          } else {
            const made = ((await post(`${PAYROLL}/Timesheets`, [timesheet], await idempotencyKey("timesheet", [tenant, period, JSON.stringify(timesheet), ...(p.attempt ? [String(p.attempt)] : [])]), "Xero did not accept it."))?.Timesheets as Row[] | undefined)?.[0];
            id = text(made?.TimesheetID); if (!id || id === NO_ID) { id = ""; throw new Stop(409, messages(made).join(" ") || "Xero did not accept it."); }
          }
          try { await post(`${PAYROLL}/Timesheets/${encodeURIComponent(id)}`, [{ ...timesheet, TimesheetID: id, Status: "APPROVED" }], null, "Xero did not approve it."); results.push({ ...base, status: "asked", timesheetId: id, timesheet }); }
          catch (e) { const why = failed(e); results.push({ ...base, status: "sent", timesheetId: id, timesheet, error: `It is a draft in Xero, not approved yet. ${why.error}` }); if (waitSeconds) again.add(p.profileId); }
        } catch (e) { results.push({ ...base, ...failed(e), ...(id ? { timesheetId: id } : {}) }); if (waitSeconds) again.add(p.profileId); }
      }
    }
    let person: Row | null = null;
    for (const l of p.leave ?? []) {
      const row = { ...base, requestId: l.requestId };
      if (stop) { results.push({ ...row, status: "failed", error: stop }); if (waitSeconds) again.add(p.profileId); continue; }
      try {
        person = await leaveTypeOn(xero, tenant, p.xeroEmployeeId, person, l, post);
        const body = leaveBody(p.xeroEmployeeId, l);
        let a = ((await post(`${PAYROLL}/LeaveApplications`, [body], await idempotencyKey("leave", [tenant, l.requestId, JSON.stringify(body), String(l.attempt ?? 0)]), "Xero did not accept the leave."))?.LeaveApplications as Row[] | undefined)?.[0];
        const id = text(a?.LeaveApplicationID); if (!a || !id || id === NO_ID) throw new Stop(409, messages(a).join(" ") || "Xero did not accept the leave.");
        if (leaveOf(a).status === "REQUESTED") a = ((await post(`${PAYROLL}/LeaveApplications/${encodeURIComponent(id)}/approve`, [], null, "Xero did not approve the leave."))?.LeaveApplications as Row[] | undefined)?.[0] ?? a;
        results.push({ ...row, status: "approved", applicationId: id });
      } catch (e) { results.push({ ...row, ...failed(e) }); if (waitSeconds) again.add(p.profileId); }
    }
  }
  // read back: "approved" is only said when Xero shows it
  const asked = results.filter((x) => x.status === "asked");
  if (asked.length) {
    let now: Row[] | null = null; try { now = await listTimesheets(xero, tenant, claim.period.startDate); } catch { /* not confirmed */ }
    for (const x of asked) {
      const there = now?.find((t) => text(t.TimesheetID) === x.timesheetId), ok = there && ["APPROVED", "PROCESSED"].includes(text(there.Status));
      x.status = ok ? "approved" : "sent"; if (!ok) x.error = there ? "Xero has it as a draft and did not approve it. Retry." : "Xero did not confirm the approval yet. Retry looks again.";
    }
  }
  return { results, again: [...again], waitSeconds };
}
/** The leave type on the person's pay template, added with no calculation when it is not there: Xero refuses leave of a type the person does not have. Lines payroll made stay as they are. */
async function leaveTypeOn(xero: Client, tenant: string, id: string, known: Row | null, l: LeaveToSend, post: (path: string, body: unknown, key: string | null, said: string) => Promise<Row | null>): Promise<Row> {
  const path = `${PAYROLL}/Employees/${encodeURIComponent(id)}`, get = async () => { const g = await xero.call(tenant, path); const e = (g.data?.Employees as Row[] | undefined)?.[0]; if (g.status === 401 || g.status === 403) throw new Stop(401, REFUSED); if (!g.ok || !e) throw new Stop(409, "The employee could not be read in Xero."); return e; };
  const has = (e: Row) => listOf(e, "LeaveLines").some((x) => text(x.LeaveTypeID) === l.leaveTypeId), e = known ?? await get();
  if (has(e)) return e;
  // rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): Skyline keeps the leave balances, so Xero counts nothing; the rule is in fixedRules.ts; no configurable value.
  const body = { ...employeeBody(detailsOf(e), ["firstName", "lastName", "dateOfBirth"]), EmployeeID: id, PayTemplate: { ...templateOf(e), LeaveLines: [...listOf(e, "LeaveLines"), { LeaveTypeID: l.leaveTypeId, CalculationType: "NOCALCULATIONREQUIRED", IsQualifyingEarnings: l.isPaid }] } };
  try { await post(path, [body], await idempotencyKey("leave-type", [tenant, String(e.UpdatedDateUTC ?? ""), String(l.attempt ?? 0), JSON.stringify(body)]), "Xero did not add the leave type to the person."); }
  catch (x) { if (x instanceof Stop && /pay\s*-?\s*run/i.test(x.message)) throw new Stop(409, "They are in a draft pay run in Xero. Delete the draft there, press Retry, then prepare the pay run again."); throw x; }
  const after = await get(); if (!has(after)) throw new Stop(409, "Xero answered, but does not show the leave type on the person.");
  return after;
}

// ---------------------------------------------------------------- the pay run
interface PayRun { id: string; calendarId: string; from: string; to: string; payDate: string | null; status: string; changedAt: string | null; row: Row }
const payRunOf = (x: Row): PayRun => ({ id: text(x.PayRunID), calendarId: text(x.PayrollCalendarID), from: xeroDate(x.PayRunPeriodStartDate) ?? "", to: xeroDate(x.PayRunPeriodEndDate) ?? "", payDate: xeroDate(x.PaymentDate), status: text(x.PayRunStatus), changedAt: xeroTime(x.UpdatedDateUTC), row: x });
/** Xero's "/Date(1573610970000+0000)/" as a point in time. */
function xeroTime(v: unknown): string | null { const ms = /^\/Date\((-?\d+)/.exec(text(v))?.[1], d = ms ? new Date(Number(ms)) : null; return d && !Number.isNaN(d.getTime()) ? d.toISOString() : null; }
const cents = (v: unknown) => Math.round(Number(v ?? 0) * 100) / 100 || 0;
const amounts = (x: Row) => ({ gross: cents(x.Wages), tax: cents(x.Tax), super: cents(x.Super), net: cents(x.NetPay) });
const day = (iso: string) => new Date(`${iso}T00:00:00Z`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric", timeZone: "UTC" });

/** The pay run of this period in Xero, made as a draft first when it is asked for and there is none. It is read back after that, so nothing is guessed. */
async function payRun(xero: Client, org: Org, period: string, prepare: boolean, by: string, db: Db): Promise<Row> {
  const tenant = org.tenantId, hoursNow = async () => await db("hr_xero_hours", { p_period: period, p_by: by }, "The hours could not be read.") as Hours;
  const before = await hoursNow(), { startDate, endDate } = before.period, calendarId = before.calendar?.id ?? "";
  if (!calendarId) throw new Stop(409, "Choose the payroll calendar of this pay schedule in Payroll setup.");
  const runs = async () => {
    try { return (await xero.pages(tenant, `${PAYROLL}/PayRuns`, "PayRuns", "pay runs", { "If-Modified-Since": new Date(Date.parse(`${startDate}T00:00:00Z`) - 400 * 864e5).toISOString() })).map(payRunOf).filter((x) => x.id && x.calendarId === calendarId); }
    catch (e) { if (e instanceof Stop && e.extra.code === "sign_in" && e.status === 502) throw new Stop(409, RECONNECT, { code: "reconnect" }); throw e; }
  };
  // payroll may add an unscheduled pay run for the same dates: the one that is known here stays the one
  const mine = (list: PayRun[]) => { const m = list.filter((x) => x.from === startDate && x.to === endDate); return m.find((x) => x.id === before.payRun?.id) ?? m.find((x) => x.status === "DRAFT") ?? m[0]; };
  let list = await runs(), run = mine(list);
  if (prepare && !run) {
    const other = list.find((x) => x.status === "DRAFT");
    if (other) throw new Stop(409, `Xero already has a draft pay run on this payroll calendar, for ${day(other.from)} to ${day(other.to)}. Post it or delete it in Xero first.`);
    // Xero makes the pay runs of a calendar one after the other, and does not take dates for that: with dates it makes an unscheduled pay run, and nobody is in it. So the next one has to be this period.
    // rule-policy: technical payroll-live-test 2026-12-29 owner (PAYROLL-LIVE-TEST): Xero's own order; the rule is in fixedRules.ts; no configurable value.
    const length = (a: string, b: string) => Math.round((Date.parse(b) - Date.parse(a)) / 864e5), newest = list.filter((x) => Math.abs(length(x.from, x.to) - length(startDate, endDate)) <= 3).sort((a, b) => b.to.localeCompare(a.to))[0];
    const first = newest ? "" : xeroDate(((await xero.read(tenant, `${PAYROLL}/PayrollCalendars/${encodeURIComponent(calendarId)}`, "payroll calendar"))?.PayrollCalendars as Row[] | undefined)?.[0]?.StartDate) ?? "";
    const next = newest ? new Date(Date.parse(`${newest.to}T00:00:00Z`) + 864e5).toISOString().slice(0, 10) : first;
    if (next && next < startDate) throw new Stop(409, `Xero makes pay runs one after the other. The next one on this payroll calendar starts on ${day(next)}: prepare and post that one first.`);
    if (next && next > startDate) throw new Stop(409, `Xero has gone past this period: its next pay run on this payroll calendar starts on ${day(next)}. Pay this period in Xero with an unscheduled pay run, and tick Included beside each name there.`);
    const claim = await db("hr_xero_pay_run_claim", { p_period: period, p_tenant: tenant, p_by: by }, "The pay run could not be prepared.");
    if (claim.error) throw new Stop(409, String(claim.error));
    if (claim.outcome === "send") {
      const failed = (why: string) => db("hr_xero_pay_run_failed", { p_period: period, p_tenant: tenant, p_reason: why }, "The result could not be saved. Open this page again in two minutes.");
      const wanted = { PayrollCalendarID: calendarId }; let why = "";
      try {
        const a = await xero.call(tenant, `${PAYROLL}/PayRuns`, { method: "POST", body: JSON.stringify([wanted]), headers: { "Idempotency-Key": crypto.randomUUID() } });
        if (a.status === 401 || a.status === 403) { await failed(RECONNECT); throw new Stop(409, RECONNECT, { code: "reconnect" }); }
        const made = (a.data?.PayRuns as Row[] | undefined)?.[0], got = made ? payRunOf(made) : null;
        if (a.status < 500 && (!a.ok || !got?.id)) why = messages(a.data).join(" ") || "Xero did not make the pay run.";
        else if (got && (got.from !== startDate || got.to !== endDate)) why = `Xero made the draft for ${day(got.from)} to ${day(got.to)}, not for this period. Delete it in Xero, and look at the dates of the payroll calendar there.`;
      } catch (e) { if (e instanceof Stop) throw e; if (e instanceof Wait) { await failed(waitText(e)); throw e; } /* no answer: it is looked for below */ }
      list = await runs(); run = mine(list);
      if (!run) { why ||= "Xero did not say whether it made the pay run. Open this page again in two minutes."; await failed(why); throw new Stop(502, why); }
    } else { list = await runs(); run = mine(list); }
  }
  let full: Row | null = null;
  if (run) { full = ((await xero.read(tenant, `${PAYROLL}/PayRuns/${encodeURIComponent(run.id)}`, "pay run"))?.PayRuns as Row[] | undefined)?.[0] ?? null; if (full) run = { ...payRunOf(full), from: run.from, to: run.to, calendarId, id: run.id }; }
  await db("hr_xero_pay_run_seen", { p_period: period, p_tenant: tenant, p_run: run?.id ?? "", p_status: run?.status ?? "", p_pay_date: run?.payDate ?? null, p_changed: run?.changedAt ?? null, p_by: by }, "The pay run could not be saved.");
  const hours = await hoursNow(), same = !prepare && (before.payRun?.status ?? "") === (hours.payRun?.status ?? "");
  if (!run) return { run: null, fresh: same, hours };
  // the last pay run that was posted before this one, to compare the pay with
  const last = list.filter((x) => x.status === "POSTED" && x.to < startDate).sort((a, b) => b.to.localeCompare(a.to))[0];
  const old = last ? ((await xero.read(tenant, `${PAYROLL}/PayRuns/${encodeURIComponent(last.id)}`, "last pay run"))?.PayRuns as Row[] | undefined)?.[0] : undefined;
  const was = new Map(((old?.Payslips as Row[] | undefined) ?? []).map((x) => [text(x.EmployeeID), cents(x.Wages)])), percent = Number(hours.payChangePercent ?? 25), slips = ((full?.Payslips as Row[] | undefined) ?? []).filter((x) => text(x.EmployeeID)); // somebody who is not ticked as Included is listed by name only
  const people = slips.map((x) => {
    const id = text(x.EmployeeID), p = (hours.staff ?? []).find((s) => s.xeroEmployeeId === id), a = amounts(x), before = was.get(id), change = before ? Math.round(((a.gross - before) / before) * 100) : null, warnings: string[] = [];
    if (!p) warnings.push("Not in this pay period in Skyline");
    if (a.net <= 0) warnings.push("The pay is zero");
    // rule-policy: business hrms.pay_change_warning_percent PAYROLL-ONE-PLACE (owner 2026-12-29): a warning only; the share is the registered rule
    if (before && Math.abs(a.gross - before) > (before * percent) / 100) warnings.push(`Pay before tax is ${Math.abs(change ?? 0)}% ${a.gross > before ? "higher" : "lower"} than in the last pay run`);
    if (a.gross > 0 && a.super <= 0) warnings.push("Super is missing");
    return { payslipId: text(x.PayslipID), xeroEmployeeId: id, profileId: p?.profileId ?? null, name: p?.name ?? [text(x.FirstName), text(x.LastName)].filter(Boolean).join(" "), ...a, warnings };
  });
  const missing = (hours.staff ?? []).filter((p) => p.state === "done" && p.xeroEmployeeId && !slips.some((x) => text(x.EmployeeID) === p.xeroEmployeeId)).map((p) => ({ profileId: p.profileId, name: p.name }));
  const total = (k: "gross" | "tax" | "super" | "net") => cents(people.reduce((n, p) => n + p[k], 0));
  return { run: { status: run.status, payDate: run.payDate, totals: { gross: total("gross"), tax: total("tax"), super: total("super"), net: total("net") } }, people, missing, comparedWith: old && last ? { from: last.from, to: last.to } : null, fresh: same, hours };
}

/** The hours on payslips, four at a time, beside the hours of Skyline. Salaried people are compared on their leave only. */
async function payslipHours(xero: Client, tenant: string, ids: string[], hours: Hours): Promise<{ slips: Row[]; waitSeconds?: number }> {
  const slips: Row[] = [], rates = new Set([hours.earningsRateId, hours.overtimeRateId, hours.holidayRateId].filter(Boolean)); let waitSeconds: number | undefined;
  const units = (x: unknown, only?: Set<unknown>) => ((x as Row[] | undefined) ?? []).filter((l) => !only || only.has(text(l.EarningsRateID))).reduce((n, l) => n + Number(l.NumberOfUnits ?? 0), 0);
  for (let i = 0; i < ids.length && waitSeconds === undefined; i += 4) {
    await Promise.all(ids.slice(i, i + 4).map(async (id) => {
      try {
        const s = (await xero.read(tenant, `${PAYROLL}/Payslip/${encodeURIComponent(id)}`, "payslip"))?.Payslip as Row | undefined; if (!s) return;
        const p = (hours.staff ?? []).find((x) => x.xeroEmployeeId === text(s.EmployeeID)), salary = p?.payBasis === "salary", leave = cents(units(s.LeaveEarningsLines)), worked = cents(units(s.TimesheetEarningsLines) + (salary ? 0 : units(s.EarningsLines, rates)));
        const ours = p ? cents((salary ? 0 : Number(p.ordinary ?? 0) + Number(p.overtime ?? 0) + Number(p.holiday ?? 0)) + (p.leave ?? []).filter((l) => l.state === "sent").reduce((n, l) => n + Number(l.hours ?? 0), 0)) : null, theirs = cents((salary ? 0 : worked) + leave);
        slips.push({ payslipId: id, hours: theirs, skyline: ours, differs: ours !== null && Math.abs(ours - theirs) >= 0.01 });
      } catch (e) { if (e instanceof Wait) waitSeconds = e.seconds; else throw e; }
    }));
  }
  return { slips, ...(waitSeconds === undefined ? {} : { waitSeconds }) };
}
function hoursOf(t: Row): number {
  if (typeof t.Hours === "number") return t.Hours;
  return ((t.TimesheetLines as Row[] | undefined) ?? []).flatMap((l) => (l.NumberOfUnits as number[] | undefined) ?? []).reduce((a, b) => a + Number(b), 0);
}
