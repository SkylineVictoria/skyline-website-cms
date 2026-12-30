/**
 * ANNUAL-REPORTING (owner 2026-12-22, "need to create these all on single click"): the seven yearly reports / charges of an RTO and
 * CRICOS provider (SLIT's ANNUAL REPORTING sheet), built from Skyline's records for one calendar year. Pure builders: the page fetches
 * the rows, these turn them into the figures and CSV files of the pack. Nothing here is submitted anywhere: each report is lodged by
 * the person responsible on the portal named in REPORTS.
 */
// rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): the regulators' report list, deadlines and portals (SLIT's annual reporting sheet); no configurable value.
import { rtoZone } from "./brandText";
export const REPORTS = [
  { no: 1, key: "avetmiss", name: "AVETMISS / Total VET Activity", to: "NCVER (or the State Training Authority)", period: "1 January to 31 December",
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    deadline: "1 January to 28 February the following year (no extensions)", portal: "NCVER AVETMISS Validation Software", url: "https://avs.ncver.edu.au", format: "NAT text files (.txt)" },
  { no: 2, key: "adc", name: "Annual Declaration on Compliance (ADC)", to: "ASQA (signed by the CEO)", period: "Set by ASQA each year",
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    deadline: "Set by ASQA (2026: 3 to 31 March)", portal: "Unique link sent by ASQA to the CEO", url: "https://www.asqa.gov.au", format: "Online declaration; save a PDF copy" },
  { no: 3, key: "tps", name: "Tuition Protection Service (TPS) levy RFI", to: "TPS (Department of Education)", period: "Previous calendar year income",
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    deadline: "RFI due early March (2026: 3 March); levy paid by the invoice date (2026: 10 April)", portal: "TPS Provider Portal", url: "https://www.tps.gov.au", format: "Online declaration; keep ledgers and refund records" },
  { no: 4, key: "qi", name: "Quality Indicator (QI) annual summary", to: "ASQA", period: "1 January to 31 December",
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    deadline: "30 June the following year (webform open 1 January to 30 June)", portal: "ASQA Quality Indicator webform", url: "https://www.asqa.gov.au", format: "Online webform; keep the survey responses" },
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  { no: 5, key: "agents", name: "Education agent commission data collection", to: "Department of Education", period: "Set in each collection request",
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    deadline: "As in the Department's request (nil return required)", portal: "PRISMS", url: "https://prisms.education.gov.au", format: "Department template in PRISMS (nil return if none)" },
  { no: 6, key: "arc", name: "ASQA Annual Registration Charge (ARC)", to: "ASQA", period: "Annual",
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    deadline: "On the ASQA invoice (sent mid to late August)", portal: "Payment instructions on the ASQA invoice", url: "https://www.asqa.gov.au", format: "Not a report: pay and keep the invoice and receipt" },
  { no: 7, key: "carc", name: "CRICOS Annual Registration Charge (CARC)", to: "Department of Education", period: "Annual",
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    deadline: "On the Department's invoice (notice from late November, paid by about late March)", portal: "Payment instructions on the invoice", url: "https://www.education.gov.au", format: "Not a report: pay and keep the invoice and receipt" },
] as const;
export type ReportKey = (typeof REPORTS)[number]["key"];

type Row = Record<string, unknown>;
const num = (v: unknown) => Number(v ?? 0) || 0;
export const dollars = (cents: number) => (Math.round(cents) / 100).toFixed(2);

/** The Melbourne calendar day of a timestamp (YYYY-MM-DD). */
export function melDay(ts: unknown): string {
  if (!ts) return "";
  const d = new Date(String(ts));
  if (Number.isNaN(d.getTime())) return String(ts).slice(0, 10);
  return new Intl.DateTimeFormat("en-CA", { timeZone: rtoZone(), year: "numeric", month: "2-digit", day: "2-digit" }).format(d);
}
const inYear = (day: string, year: number) => day.startsWith(`${year}-`);

export function toCsv(rows: Row[], cols?: string[]): string {
  const keys = cols ?? [...new Set(rows.flatMap((r) => Object.keys(r)))];
  const cell = (v: unknown) => { const s = v === null || v === undefined ? "" : String(v); return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s; };
  return [keys.join(","), ...rows.map((r) => keys.map((k) => cell(r[k])).join(","))].join("\r\n") + "\r\n";
}

export interface Provider { name: string; legalName: string; abn: string; rto: string; cricos: string; contact: string; phone: string; email: string; address: string }
export function providerOf(s: Row | null): Provider {
  const t = (k: string) => String(s?.[k] ?? "").trim();
  const address = [t("avetmiss_address_line1"), t("avetmiss_address_line2"), t("avetmiss_suburb"), t("avetmiss_state_code"), t("avetmiss_postcode")].filter(Boolean).join(", ") || t("address");
  return { name: t("name"), legalName: t("legal_name") || t("avetmiss_legal_name") || t("org_entity_name"), abn: t("abn"), rto: t("avetmiss_toid") || t("rto"),
    cricos: t("cricos"), contact: t("avetmiss_contact_name"), phone: t("avetmiss_contact_phone") || t("phone"), email: t("avetmiss_contact_email") || t("email"), address };
}
export const providerRows = (p: Provider) => [
  { field: "Trading name", value: p.name }, { field: "Legal name", value: p.legalName }, { field: "ABN", value: p.abn },
  { field: "RTO number", value: p.rto }, { field: "CRICOS provider code", value: p.cricos }, { field: "Contact", value: p.contact },
  { field: "Phone", value: p.phone }, { field: "Email", value: p.email }, { field: "Address", value: p.address },
];

/** Share of an invoice that is tuition (non-waived items), by item totals; null when the invoice has no items. */
export function tuitionShares(items: Row[]): Map<string, number> {
  const tot = new Map<string, [number, number]>();
  for (const i of items) {
    if (i.waived_at) continue;
    const k = String(i.invoice_id); const t = tot.get(k) ?? [0, 0]; const c = num(i.total_cents);
    t[1] += c; if (i.fee_type === "tuition") t[0] += c; tot.set(k, t);
  }
  return new Map([...tot].filter(([, [, all]]) => all > 0).map(([k, [tu, all]]) => [k, tu / all]));
}

export interface TpsResult {
  summary: Row[]; receipts: Row[]; refunds: Row[];
  overseasTuitionCents: number; overseasRefundCents: number; overseasStudents: number; commenced: number; domestic: number; carcEnrolments: number;
}
/** TPS: tuition fees received from overseas students in the year (allocated to invoices pro rata by tuition items; an unallocated
 *  payment counts by its own fee type), tuition refunds paid in the year, and overseas student numbers. */
export function buildTps(year: number, d: { payments: Row[]; allocations: Row[]; items: Row[]; students: Row[]; refunds: Row[]; enrolments: Row[] }): TpsResult {
  const intl = new Map(d.students.map((s) => [String(s.id), s]));
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  const isIntl = (id: unknown) => intl.get(String(id))?.residency_status === "international";
  const shares = tuitionShares(d.items);
  const allocBy = new Map<string, Row[]>();
  for (const a of d.allocations) { const k = String(a.payment_id); allocBy.set(k, [...(allocBy.get(k) ?? []), a]); }
  const paymentTuition = new Map<string, number>(); // payment id -> tuition share of its net amount
  const receipts: Row[] = [];
  let tuition = 0;
  for (const p of d.payments) {
    const net = num(p.amount_paid_cents) - num(p.amount_refunded_cents);
    const allocs = allocBy.get(String(p.id)) ?? [];
    const allocated = allocs.reduce((n, a) => n + num(a.amount_cents), 0);
    const tu = allocated > 0 ? allocs.reduce((n, a) => n + num(a.amount_cents) * (shares.get(String(a.invoice_id)) ?? 0), 0) : (p.fee_type === "tuition" ? num(p.amount_paid_cents) : 0);
    const share = allocated > 0 ? tu / allocated : (p.fee_type === "tuition" ? 1 : 0);
    paymentTuition.set(String(p.id), share);
    const day = melDay(p.paid_at);
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    if (!isIntl(p.student_id) || !inYear(day, year) || !["paid", "refunded"].includes(String(p.status))) continue;
    const tuitionCents = Math.round(num(p.amount_paid_cents) * share);
    tuition += tuitionCents;
    const s = intl.get(String(p.student_id));
    receipts.push({ paid_on: day, receipt: p.receipt_number ?? "", student_number: s?.student_number ?? "", student: s?.full_name ?? "", method: p.method ?? "",
      amount_paid: dollars(num(p.amount_paid_cents)), tuition_part: dollars(tuitionCents), net_after_later_refunds: dollars(net) });
  }
  const refunds: Row[] = [];
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  let refunded = 0;
  for (const r of d.refunds) {
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    if (r.status !== "succeeded" || !inYear(String(r.refunded_on ?? ""), year) || !isIntl(r.student_id)) continue;
    const share = paymentTuition.get(String(r.payment_id)) ?? 1;
    const cents = Math.round(num(r.amount_cents) * share);
    refunded += cents;
    const s = intl.get(String(r.student_id));
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    refunds.push({ refunded_on: r.refunded_on, student_number: s?.student_number ?? "", student: s?.full_name ?? "", method: r.method ?? "", amount: dollars(num(r.amount_cents)), tuition_part: dollars(cents) });
  }
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  const live = d.enrolments.filter((e) => !e.archived_at && e.status !== "tentative" && isIntl(e.student_id));
  const start = (e: Row) => String(e.actual_start_date ?? e.course_start_date ?? e.planned_start_date ?? "");
  const end = (e: Row) => String(e.actual_completion_date ?? e.withdrawn_on ?? e.course_end_date ?? e.expected_end_date ?? "9999-12-31");
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  const enrolled = new Set(live.filter((e) => start(e) && start(e) <= `${year}-12-31` && end(e) >= `${year}-01-01`).map((e) => String(e.student_id)));
  const commenced = new Set(live.filter((e) => inYear(start(e), year)).map((e) => String(e.student_id)));
  // ANNUAL-REPORTING-INPUTS: domestic enrolments for the TPS RFI, and CARC enrolments (each overseas enrolment studying in the year
  // counts 0.25 under 13 weeks, 0.5 under 26 weeks, otherwise 1; Department of Education CARC notice).
  const inYearRange = (e: Row) => !!start(e) && start(e) <= `${year}-12-31` && end(e) >= `${year}-01-01`;
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): domestic = not an overseas student; no configurable value.
  const domestic = d.enrolments.filter((e) => !e.archived_at && e.status !== "tentative" && !isIntl(e.student_id) && inYearRange(e)).length;
  const weeks = (e: Row) => { const a = Date.parse(start(e)), b = Date.parse(String(e.course_end_date ?? e.expected_end_date ?? "")); return Number.isFinite(a) && Number.isFinite(b) ? (b - a) / 604800000 : 52; };
  // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): CARC enrolment weights 0.25 / 0.5 / 1 by course length (13 / 26 weeks); no configurable value.
  const carcEnrolments = live.filter(inYearRange).reduce((t, e) => t + (weeks(e) < 13 ? 0.25 : weeks(e) < 26 ? 0.5 : 1), 0);
  const summary = [
    { item: `Overseas student tuition fees received ${year} (AUD)`, value: dollars(tuition) },
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    { item: `Tuition refunds paid to overseas students ${year} (AUD)`, value: dollars(refunded) },
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    { item: `Net overseas tuition income ${year} (AUD)`, value: dollars(tuition - refunded) },
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    { item: `Overseas students enrolled during ${year}`, value: enrolled.size },
    { item: `Overseas students commenced in ${year}`, value: commenced.size },
    { item: "Receipts counted", value: receipts.length },
  ];
  return { summary, receipts, refunds, overseasTuitionCents: tuition, overseasRefundCents: refunded, overseasStudents: enrolled.size, commenced: commenced.size, domestic, carcEnrolments };
}

const BENEFIT: Record<string, string> = { monetary_direct: "Direct monetary", monetary_indirect: "Indirect monetary", non_monetary: "Non-monetary" };
/** Agent commissions paid in the period, per agency and benefit type; nil return when there are none. */
export function buildCommissions(from: string, to: string, d: { commissions: Row[]; agencies: Row[]; students: Row[] }) {
  const ag = new Map(d.agencies.map((a) => [String(a.id), a]));
  const st = new Map(d.students.map((s) => [String(s.id), s]));
  const rows = d.commissions.filter((c) => { const day = String(c.paid_on ?? ""); return day >= from && day <= to; });
  const detail = rows.map((c) => {
    const a = ag.get(String(c.agency_id)); const s = st.get(String(c.student_id));
    return { paid_on: c.paid_on, agency: a?.name ?? "", agency_abn: a?.registration_number ?? "", benefit: BENEFIT[String(c.benefit_type)] ?? c.benefit_type,
      student_number: s?.student_number ?? "", student: s?.full_name ?? "", amount_ex_gst: dollars(num(c.amount_cents)), gst: dollars(num(c.gst_cents)),
      currency: String(c.currency ?? "aud").toUpperCase(), reference: c.external_reference ?? "", source: c.source ?? "" };
  });
  const by = new Map<string, Row>();
  for (const c of rows) {
    const a = ag.get(String(c.agency_id)); const k = String(c.agency_id ?? "?");
    const r = by.get(k) ?? { agency: a?.name ?? "(no agency)", agency_abn: a?.registration_number ?? "", country: a?.country ?? "", direct_monetary: 0, indirect_monetary: 0, non_monetary: 0, students: new Set<string>() };
    const col = c.benefit_type === "monetary_indirect" ? "indirect_monetary" : c.benefit_type === "non_monetary" ? "non_monetary" : "direct_monetary";
    r[col] = num(r[col]) + num(c.amount_cents);
    if (c.student_id) (r.students as Set<string>).add(String(c.student_id));
    by.set(k, r);
  }
  const summary = [...by.values()].map((r) => ({ agency: String(r.agency ?? ""), agency_abn: String(r.agency_abn ?? ""), country: String(r.country ?? ""), direct_monetary: dollars(num(r.direct_monetary)), indirect_monetary: dollars(num(r.indirect_monetary)),
    non_monetary: dollars(num(r.non_monetary)), students: (r.students as Set<string>).size }));
  const total = rows.reduce((n, c) => n + num(c.amount_cents), 0);
  return { detail, summary, total, nil: rows.length === 0 };
}

/** Qualifications / courses on scope today and the CRICOS-registered ones with their register fees. */
export function buildScope(courses: Row[], today: string) {
  const live = courses.filter((c) => !c.archived_at && c.tga_on_scope !== false && !(c.tga_scope_end_date && String(c.tga_scope_end_date) < today));
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  const scope = live.map((c) => ({ code: c.code ?? "", name: c.name ?? c.title ?? "", scope_status: c.tga_scope_status ?? "", scope_end: c.tga_scope_end_date ?? "", cricos_code: String(c.cricos ?? c.cricos_course_code ?? "") }));
  // ANNUAL-REPORTING-SYSTEM-CHECK: a CRICOS course is one registered on CRICOS (cms_courses.cricos_registered / cricos code).
  const cricosCode = (c: Row) => String(c.cricos ?? c.cricos_course_code ?? "").trim();
  const cricos = live.filter((c) => c.cricos_registered === true || cricosCode(c)).map((c) => ({ code: c.code ?? "", name: c.name ?? c.title ?? "", cricos_code: cricosCode(c),
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    duration_weeks: c.cricos_duration_weeks ?? "", tuition_fee: c.cricos_tuition_fee ?? "", non_tuition_fee: c.cricos_non_tuition_fee ?? "", total_cost: c.cricos_total_cost ?? "" }));
  const providerCode = String(live.find((c) => c.cricos_provider_code)?.cricos_provider_code ?? "");
  return { scope, cricos, providerCode };
}
