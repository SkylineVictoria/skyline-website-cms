/**
 * ANNUAL-REPORTING (owner 2026-12-22, "need to create these all on single click"): one button builds the year's pack for all seven
 * regulator reports / charges on SLIT's annual reporting sheet (AVETMISS, ADC, TPS, QI, agent commissions, ARC, CARC) from Skyline's
 * records and downloads it as one ZIP: a checklist with each deadline and portal, the NAT files, and the figures and evidence CSVs.
 * Read-only: nothing is lodged anywhere; what Skyline does not hold (QI surveys, invoices) is marked "needs input".
 */
import { brandText } from "@/lib/brandText";
import { useCallback, useEffect, useRef, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { avetmissReport } from "@/pages/admin/lib/officeUse";
import { natText, natContactProblems } from "@/lib/avetmissNatText";
import SearchableSelect from "@/components/ui/SearchableSelect";
import AnnualReportInputs from "./AnnualReportInputs";
import { summarise, type SurveyInvite } from "@/lib/qiSurvey";
import { missingInputs, inputRows, startingAnswers, adcEvidence, fitProperEvidence, type Inputs, type ReportInput, type SuggestCtx, type PersonInControl } from "@/lib/annualReportInputs";
import { REPORTS, type ReportKey, buildTps, buildCommissions, buildScope, providerOf, providerRows, toCsv, dollars, melDay } from "@/lib/annualReports";

type Row = Record<string, unknown>;
// rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
type Status = { state: "ready" | "input" | "waiting" | "error"; figures: string; note: string };
// rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): NAT file list of AVETMISS release 8.0; no configurable value.
const NAT = ["NAT00010", "NAT00020", "NAT00030", "NAT00060", "NAT00080", "NAT00085", "NAT00090", "NAT00100", "NAT00120", "NAT00130"];
const PAGE = 1000;

/** Every row of a query, a page of 1000 at a time (PostgREST caps one response). */
async function all(build: () => { range: (a: number, b: number) => PromiseLike<{ data: unknown; error: { message: string } | null }> }): Promise<Row[]> {
  const out: Row[] = [];
  for (let from = 0; ; from += PAGE) {
    const { data, error } = await build().range(from, from + PAGE - 1);
    if (error) throw new Error(error.message);
    const rows = (data ?? []) as Row[];
    out.push(...rows);
    if (rows.length < PAGE) return out;
  }
}
/** Rows whose column is in a list of ids, in chunks. */
async function byIds(table: string, cols: string, col: string, ids: string[]): Promise<Row[]> {
  const out: Row[] = [];
  const uniq = [...new Set(ids.filter(Boolean))];
  for (let i = 0; i < uniq.length; i += 200) out.push(...await all(() => supabase.from(table).select(cols).in(col, uniq.slice(i, i + 200))));
  return out;
}
function save(name: string, data: ArrayBuffer, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const a = document.createElement("a"); a.href = url; a.download = name; a.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
// rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
const fail = (e: unknown): Status => ({ state: "error", figures: "", note: e instanceof Error ? e.message : "Could not be built." });

async function loadInputs(year: number): Promise<Inputs> {
  const { data, error } = await supabase.from("annual_report_inputs").select("id,report,data,lodged_on,reference").eq("report_year", year);
  if (error) throw new Error(error.message);
  const out: Inputs = {};
  for (const r of (data ?? []) as { id: string; report: ReportKey; data: ReportInput["data"]; lodged_on: string | null; reference: string | null }[]) out[r.report] = { id: r.id, data: r.data ?? {}, lodged_on: r.lodged_on, reference: r.reference };
  return out;
}

export default function AnnualReportingPage() {
  const thisYear = new Date().getFullYear();
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): the years offered (last year first, this year and two before); no configurable value.
  const years = [thisYear - 1, thisYear, thisYear - 2, thisYear - 3];
  // COMPLIANCE-MODULE section 3: opened from Compliance › Calendar with ?year=<year> (one of the years offered).
  const asked = Number(useSearchParams()[0].get("year"));
  const [year, setYear] = useState(years.includes(asked) ? asked : thisYear - 1);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState<Partial<Record<ReportKey, Status>> | null>(null);
  // ANNUAL-REPORTING-ONE-CLICK (owner 2026-12-22, "make it useful plz for admin to grab what he want with one click and show proper data"):
  // the pack is built as soon as the page opens (and when the year changes); each report shows its figures and downloads with one click.
  const [pack, setPack] = useState<{ year: number; files: Record<string, Uint8Array>; details: Partial<Record<ReportKey, Row[]>>; ctx: SuggestCtx } | null>(null);
  const [open, setOpen] = useState<ReportKey | null>(null);
  const run = useRef(0);
  const [inputs, setInputs] = useState<Inputs>({});
  const [editing, setEditing] = useState<ReportKey | null>(null);
  useEffect(() => { setInputs({}); loadInputs(year).then(setInputs).catch((e) => setError(e instanceof Error ? e.message : "Your saved answers could not be read.")); }, [year]);
  // ANNUAL-REPORTING-SYSTEM-CHECK (owner 2026-12-22, "fill in need to be checked by system first"): the people in control back the ADC.
  const [people, setPeople] = useState<PersonInControl[]>([]);
  // QI-SURVEYS: the year's survey links and answers feed the QI report.
  const [surveys, setSurveys] = useState<SurveyInvite[]>([]);
  useEffect(() => { void supabase.from("qi_survey_invites").select("kind,answered_at,answers").eq("report_year", year).then(({ data }) => setSurveys((data ?? []) as SurveyInvite[])); }, [year, editing]);
  useEffect(() => { void supabase.from("persons_in_control").select("id,full_name,role,declared_on,active").then(({ data }) => setPeople((data ?? []) as PersonInControl[])); }, [year, editing]);

  const buildAll = useCallback(async (year: number) => {
    const me = ++run.current;
    setError(""); setStatus(null); setPack(null);
    const det: Partial<Record<ReportKey, Row[]>> = {};
    const from = `${year}-01-01`, to = `${year}-12-31`, today = melDay(new Date().toISOString());
    const { strToU8 } = await import("fflate");
    const files: Record<string, Uint8Array> = {};
    const put = (name: string, rows: Row[], cols?: string[]) => { files[name] = strToU8(toCsv(rows, cols)); };
    const st: Partial<Record<ReportKey, Status>> = {};
    try {
      setBusy("Reading provider details");
      const { data: settings } = await supabase.from("cms_settings").select("*").eq("id", 1).maybeSingle();
      const provider = providerOf(settings as Row | null);
      put("00_Provider_details.csv", providerRows(provider));

      // 1. AVETMISS
      setBusy("Building the AVETMISS NAT files");
      let avet: Awaited<ReturnType<typeof avetmissReport>> | null = null;
      let avetProblemCount: number | null = null;
      let nonMonetary: string[] = [];
      let learnerIds: string[] = [];
      try {
        avet = await avetmissReport(from, to);
        const extra = avet.extra ?? { clients: {}, completed: {} };
        for (const nat of NAT) { const f = natText(nat, avet.files[nat] ?? [], extra); files[`01_AVETMISS/${f.name}`] = strToU8(f.text); }
        const problems = [...avet.problems.map((p) => ({ file: p.nat, record: p.key, student: p.studentName ?? "", problem: p.problem })),
          ...natContactProblems(avet.files, extra).map((p) => ({ file: p.nat, record: p.key, student: "", problem: p.problem }))];
        put("01_AVETMISS/problems_to_fix.csv", problems, ["file", "record", "student", "problem"]);
        avetProblemCount = problems.length;
        const nums = (avet.files.NAT00080 ?? []).map((x) => String(x.client_id ?? "")).filter(Boolean);
        // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): display / design data; no configurable value.
        learnerIds = (await byIds("enrollment_students", "id,student_number", "student_number", nums)).map((x) => String(x.id));
        det.avetmiss = [...NAT.map((nat) => ({ item: nat, value: `${avet!.counts[nat] ?? 0} record${(avet!.counts[nat] ?? 0) === 1 ? "" : "s"}` })),
          { item: "Problems to fix", value: problems.length }, { item: "Students without the NCVER privacy notice", value: avet.privacyMissing?.length ?? 0 }];
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        st.avetmiss = { state: problems.length ? "input" : "ready", figures: `${avet.counts.NAT00080 ?? 0} students, ${avet.counts.NAT00120 ?? 0} unit enrolments, ${avet.counts.NAT00130 ?? 0} completions`,
          note: problems.length ? `${problems.length} problem${problems.length === 1 ? "" : "s"} to fix first (Reports › AVETMISS reports)` : "NAT files ready for NCVER's validation software" };
      } catch (e) { st.avetmiss = fail(e); }

      // 3 + 7. TPS and CARC: overseas tuition income, refunds, overseas students
      setBusy("Adding up overseas tuition income and refunds");
      let tps: ReturnType<typeof buildTps> | null = null;
      try {
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const payments = await all(() => supabase.from("payments").select("id,student_id,status,amount_paid_cents,amount_refunded_cents,paid_at,fee_type,receipt_number,method")
          // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
          .in("status", ["paid", "refunded"]).gte("paid_at", `${year - 1}-12-31T00:00:00Z`).lt("paid_at", `${year + 1}-01-01T14:00:00Z`));
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const tx = await all(() => supabase.from("finance_refund_transactions").select("refund_id,payment_id,amount_cents,method,status,refunded_on")
          .eq("status", "succeeded").gte("refunded_on", from).lte("refunded_on", to));
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const refundOwners = new Map((await byIds("finance_refunds", "id,student_id", "id", tx.map((t) => String(t.refund_id)))).map((r) => [String(r.id), r.student_id]));
        const refunds = tx.map((t) => ({ ...t, student_id: refundOwners.get(String(t.refund_id)) }));
        const allocations = await byIds("payment_allocations", "payment_id,invoice_id,amount_cents", "payment_id", [...payments.map((p) => String(p.id)), ...tx.map((t) => String(t.payment_id ?? ""))]);
        const items = await byIds("student_invoice_items", "invoice_id,fee_type,total_cents,waived_at", "invoice_id", allocations.map((a) => String(a.invoice_id)));
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const students = await all(() => supabase.from("enrollment_students").select("id,full_name,student_number,residency_status").eq("residency_status", "international"));
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const enrolments = await all(() => supabase.from("intake_enrolments").select("student_id,status,archived_at,enrolment_type,actual_start_date,course_start_date,planned_start_date,course_end_date,expected_end_date,actual_completion_date,withdrawn_on"));
        tps = buildTps(year, { payments, allocations, items, students, refunds, enrolments });
        put("03_TPS/summary.csv", [...providerRows(provider).map((r) => ({ item: r.field, value: r.value })), ...tps.summary], ["item", "value"]);
        put("03_TPS/tuition_receipts.csv", tps.receipts);
        put("03_TPS/tuition_refunds.csv", tps.refunds);
        det.tps = tps.summary;
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        st.tps = { state: "ready", figures: `$${dollars(tps.overseasTuitionCents)} tuition received, $${dollars(tps.overseasRefundCents)} refunded, ${tps.overseasStudents} overseas students`,
          // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
          note: "Declare on the TPS Provider Portal; keep the receipts and refunds files" };
      } catch (e) { st.tps = fail(e); }

      // 6 + 7. Scope and CRICOS courses (ARC, CARC)
      setBusy("Reading the scope and CRICOS courses");
      let scope: ReturnType<typeof buildScope> | null = null;
      try {
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const courses = await all(() => supabase.from("cms_courses").select("id,code,name,archived_at,tga_on_scope,tga_scope_end_date,tga_scope_status,cricos,cricos_registered,cricos_provider_code,cricos_duration_weeks,cricos_tuition_fee,cricos_non_tuition_fee,cricos_total_cost"));
        scope = buildScope(courses, today);
        if (!provider.cricos && scope.providerCode) provider.cricos = scope.providerCode;
      } catch (e) { st.arc = fail(e); st.carc = fail(e); }
      const invoiceRows = [{ item: "Invoice number", value: "" }, { item: "Amount payable (AUD)", value: "" }, { item: "Due date (from the invoice)", value: "" }, { item: "Payment date", value: "" }, { item: "Receipt reference", value: "" }];
      if (scope) {
        put("06_ARC/summary.csv", [{ item: "RTO number", value: provider.rto }, { item: "Legal name", value: provider.legalName }, { item: "Courses on scope", value: scope.scope.length },
          { item: `Students reported in ${year} (NAT00080)`, value: avet?.counts.NAT00080 ?? "" }, ...invoiceRows], ["item", "value"]);
        put("06_ARC/scope.csv", scope.scope);
        det.arc = [{ item: "RTO number", value: provider.rto }, { item: "Courses on scope", value: scope.scope.length }, { item: `Students reported in ${year} (NAT00080)`, value: avet?.counts.NAT00080 ?? "" }, { item: "Invoice, amount and receipt", value: "From the ASQA invoice (fill in summary.csv)" }];
        st.arc = { state: "input", figures: `${scope.scope.length} courses on scope, ${avet?.counts.NAT00080 ?? "?"} students`, note: "Enter the ASQA invoice and payment: click Fill in" };
        put("07_CARC/summary.csv", [{ item: "CRICOS provider code", value: provider.cricos }, { item: "CRICOS-registered courses", value: scope.cricos.length },
          // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
          { item: `Overseas students enrolled during ${year}`, value: tps?.overseasStudents ?? "" }, { item: `Overseas students commenced in ${year}`, value: tps?.commenced ?? "" }, ...invoiceRows], ["item", "value"]);
        put("07_CARC/cricos_courses.csv", scope.cricos);
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING-ONE-CLICK): display / design data; no configurable value.
        det.carc = [{ item: "CRICOS provider code", value: provider.cricos }, { item: "CRICOS-registered courses", value: scope.cricos.length }, { item: `Overseas students enrolled during ${year}`, value: tps?.overseasStudents ?? "" }, { item: `Overseas students commenced in ${year}`, value: tps?.commenced ?? "" }, { item: "Invoice, amount and receipt", value: "From the Department's invoice (fill in summary.csv)" }];
        put("03_TPS/cricos_course_fees.csv", scope.cricos);
        st.carc = { state: "input", figures: `${scope.cricos.length} CRICOS courses, ${tps?.overseasStudents ?? "?"} overseas students`, note: "Enter the Department's invoice and payment: click Fill in" };
      }

      // 5. Agent commissions
      setBusy("Adding up agent commissions");
      try {
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const commissions = await all(() => supabase.from("agent_commissions").select("agency_id,student_id,benefit_type,amount_cents,gst_cents,currency,paid_on,source,external_reference").gte("paid_on", from).lte("paid_on", to));
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const agencies = await byIds("agencies", "id,name,registration_number,country", "id", commissions.map((c) => String(c.agency_id ?? "")));
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        const students = await byIds("enrollment_students", "id,full_name,student_number", "id", commissions.map((c) => String(c.student_id ?? "")));
        const c = buildCommissions(from, to, { commissions, agencies, students });
        nonMonetary = c.detail.filter((x) => x.benefit === "Non-monetary").map((x) => `${x.agency || "Agency"}: non-monetary benefit worth $${x.amount_ex_gst}${x.reference ? ` (${String(x.reference)})` : ""}`);
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        put("05_Agent_commissions/per_agency.csv", c.nil ? [{ agency: "NIL RETURN: no commissions or benefits paid to education agents in this period" }] : c.summary);
        put("05_Agent_commissions/detail.csv", c.detail);
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING-ONE-CLICK): display / design data; no configurable value.
        det.agents = c.nil ? [{ item: `${from} to ${to}`, value: "Nil return: no commissions or benefits paid" }] : c.summary.map((a) => ({ item: `${a.agency}${a.agency_abn ? ` (ABN ${a.agency_abn})` : ""}`, value: `direct ${a.direct_monetary} · indirect ${a.indirect_monetary} · non-monetary ${a.non_monetary} · ${a.students} student${a.students === 1 ? "" : "s"}` }));
        st.agents = { state: "ready", figures: c.nil ? "Nil return" : `$${dollars(c.total)} to ${c.summary.length} agenc${c.summary.length === 1 ? "y" : "ies"}`,
          note: `Covers ${from} to ${to}; use the period in the Department's request` };
      } catch (e) { st.agents = fail(e); }

      // 2. ADC: provider details and the evidence for each declaration
      const avetProblems = st.avetmiss?.state === "ready" ? 0 : null;
      const adc = [
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        { statement: "The RTO has reviewed its compliance obligations", evidence: "Business rules register (Manage Rules) and compliance settings", status: "CEO to confirm" },
        { statement: "Records and provider information are accurate and up to date", evidence: [provider.legalName, provider.abn && `ABN ${provider.abn}`, provider.rto && `RTO ${provider.rto}`, provider.cricos && `CRICOS ${provider.cricos}`].filter(Boolean).join(", "),
          // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
          status: provider.abn && provider.rto && provider.cricos ? "Provider details complete" : "Provider details incomplete: check Settings" },
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        { statement: "AVETMISS data is complete and valid", evidence: st.avetmiss?.figures ?? "", status: avetProblems === 0 ? "No problems" : st.avetmiss?.note ?? "" },
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        { statement: "Students acknowledged the NCVER privacy notice", evidence: `${avet?.privacyMissing?.length ?? "?"} reported students without an acknowledgement`, status: avet?.privacyMissing?.length ? "Follow up" : "OK" },
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        { statement: "Regulatory risks are monitored and addressed", evidence: "", status: "CEO to confirm" },
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        { statement: "The RTO complies with the Standards for RTOs and the ESOS framework", evidence: "", status: "CEO to confirm" },
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        { statement: "Other questions in ASQA's form this year", evidence: "", status: "Answer on ASQA's form" },
      ];
      put("02_ADC/declaration_checklist.csv", adc);
      // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING-ONE-CLICK): display / design data; no configurable value.
      det.adc = adc.map((a) => ({ item: a.statement, value: [a.status, a.evidence].filter(Boolean).join(" · ") }));
      st.adc = { state: "input", figures: provider.legalName || provider.name, note: "The CEO confirms the three declarations: click Fill in" };

      // 4. QI: Skyline holds no survey responses yet
      put("04_QI/summary_to_complete.csv", [
        { item: `Learners reported in ${year} (NAT00080)`, value: avet?.counts.NAT00080 ?? "" },
        { item: "Learner engagement surveys distributed", value: "" }, { item: "Learner engagement surveys received", value: "" },
        { item: "Employer satisfaction surveys distributed", value: "" }, { item: "Employer satisfaction surveys received", value: "" },
        { item: "Summary of feedback and key findings", value: "" }, { item: "How the feedback improved training, assessment and student services", value: "" },
      ], ["item", "value"]);
      det.qi = [{ item: `Learners reported in ${year} (NAT00080)`, value: avet?.counts.NAT00080 ?? "" }, { item: "Survey counts, findings and improvements", value: brandText("Not held in Skyline: fill in summary_to_complete.csv") }];
      st.qi = { state: "input", figures: `${avet?.counts.NAT00080 ?? "?"} learners`, note: "Enter the survey counts and findings: click Fill in" };

      // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
      put("00_Checklist.csv", REPORTS.map((r) => ({ no: r.no, report: r.name, status: st[r.key]?.state === "ready" ? "Ready" : st[r.key]?.state === "error" ? "Could not be built" : "Needs input",
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        figures: st[r.key]?.figures ?? "", next_step: st[r.key]?.note ?? "", to: r.to, period: r.period, deadline: r.deadline, portal: r.portal, link: r.url, format: r.format })));
      if (me !== run.current) return;
      setPack({ year, files, details: det, ctx: {
        // rule-policy: technical annual-reporting-inputs 2026-12-22 owner (ANNUAL-REPORTING-INPUTS): suggested answers / display; no configurable value.
        year, learners: avet?.counts.NAT00080 ?? null, domesticEnrolments: tps?.domestic ?? null, carcEnrolments: tps?.carcEnrolments ?? null, nonMonetary,
        learnerIds, providerComplete: !!(provider.legalName && provider.abn && provider.rto && provider.cricos), avetProblems: avetProblemCount, privacyMissing: avet?.privacyMissing?.length ?? null } }); setStatus(st);
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    } catch (e) { if (me === run.current) { setError(e instanceof Error ? e.message : "The pack could not be built."); setStatus(st); } }
    finally { if (me === run.current) setBusy(""); }
  }, []);
  useEffect(() => { void buildAll(year); }, [buildAll, year]);

  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING-ONE-CLICK): display / design data; no configurable value.
  const FOLDER: Record<ReportKey, string> = { avetmiss: "01_AVETMISS/", adc: "02_ADC/", tps: "03_TPS/", qi: "04_QI/", agents: "05_Agent_commissions/", arc: "06_ARC/", carc: "07_CARC/" };
  const download = async (key?: ReportKey) => {
    if (!pack) return;
    const { zipSync } = await import("fflate");
    const { strToU8 } = await import("fflate");
    const files = { ...pack.files };
    for (const k of Object.keys(FOLDER) as ReportKey[]) files[`${FOLDER[k]}your_answers.csv`] = strToU8(toCsv(inputRows(k, answers(k)), ["item", "value"]));
    const picked = Object.fromEntries(Object.entries(files).filter(([name]) => !key || name.startsWith(FOLDER[key]) || name === "00_Provider_details.csv"));
    const zipped = zipSync(picked);
    const name = key ? `SLIT_${FOLDER[key].replace(/^\d+_|\/$/g, "")}_${pack.year}.zip` : `SLIT_annual_reporting_${pack.year}.zip`;
    save(name, zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer, "application/zip");
  };

  // ANNUAL-REPORTING-INPUTS: the status with what was typed: lodged (date), the answers still missing, or ready.
  const ctxOf = (c: SuggestCtx): SuggestCtx => (surveys.length ? { ...c, qi: { learner: summarise("learner", surveys), employer: summarise("employer", surveys) } } : c);
  const evidenceFor = (key: ReportKey): Record<string, { ok: boolean; text: string }> => pack && key === "adc" ? { ...adcEvidence(ctxOf(pack.ctx)), fit_proper: fitProperEvidence(people, pack.year) } : {};
  /** The saved answers, or (nothing saved) the answers Skyline works out from its records. */
  const answers = (key: ReportKey): ReportInput | undefined => inputs[key] ?? (pack ? { data: startingAnswers(key, ctxOf(pack.ctx), evidenceFor(key)), lodged_on: null, reference: null } : undefined);
  const effective = (key: ReportKey, s?: Status): Status | undefined => {
    if (!s || s.state === "error") return s;
    // rule-policy: regulatory annual-reporting 2026-12-22 owner (ANNUAL-REPORTING-SYSTEM-CHECK): no QI summary when no training was reported (AVETMISS nil return); source https://www.asqa.gov.au/rtos/2025-standards-rtos and https://www.education.gov.au/esos-framework; no configurable value.
    if (key === "qi" && pack?.ctx.learners === 0) return { ...s, state: "ready", figures: "Not required", note: `No training reported in ${pack.year} (AVETMISS nil return): ASQA does not need a QI summary` };
    const missing = missingInputs(key, answers(key));
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING-SYSTEM-CHECK): an invoice charge waits for its invoice; no configurable value.
    if ((key === "arc" || key === "carc") && missing.length && !inputs[key]?.lodged_on) return { ...s, state: "waiting", note: key === "arc" ? "Nothing to do until ASQA's invoice arrives (mid to late August); then click Enter invoice" : `Nothing to do until the Department's notice arrives (from late November)${pack?.ctx.carcEnrolments !== null && pack?.ctx.carcEnrolments !== undefined ? `; estimate $${(222 + 321 + 5 * ctxOf(pack.ctx).carcEnrolments).toFixed(2)}` : ""}` };
    if (missing.length) return { ...s, state: "input", note: brandText(`Skyline cannot work out ${missing.length} answer${missing.length === 1 ? "" : "s"}: ${missing.slice(0, 2).join("; ")}${missing.length > 2 ? "…" : ""}`) };
    if (key === "avetmiss" && s.state === "input") return s;
    return { ...s, state: "ready" };
  };
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  const chip = (key: ReportKey, s?: Status) => inputs[key]?.lodged_on && s ? <span className="whitespace-nowrap rounded-full bg-sky-100 px-2 py-0.5 text-xs font-semibold text-sky-800">{key === "arc" || key === "carc" ? "Paid" : "Lodged"} {inputs[key]?.lodged_on}</span> : !s ? null : s.state === "ready" ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Ready</span>
    : s.state === "error" ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Could not be built</span>
    : s.state === "waiting" ? <span className="whitespace-nowrap rounded-full bg-background-100 px-2 py-0.5 text-xs font-semibold text-foreground-700">Waiting for invoice</span>
    : <span className="whitespace-nowrap rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Needs input</span>;

  return <div className="mx-auto max-w-[1500px] space-y-4 pb-12" data-testid="annual-reporting">
    <header>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">Annual reporting</h1>
      {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}
      <p className="text-sm text-foreground-500">{brandText("All seven yearly reports and charges in one pack: AVETMISS, ASQA declaration, TPS levy, Quality Indicators, agent commissions, ARC and CARC. Built from Skyline’s records; you lodge each one on its portal.")}</p>
    </header>
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-semibold text-foreground-600">Reporting year
        <SearchableSelect aria-label="Reporting year" className="mt-1 block rounded-lg border border-background-300 bg-white px-3 py-2 text-sm" value={String(year)} onChange={(e) => setYear(Number(e.target.value))}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </SearchableSelect>
      </label>
      <button type="button" data-testid="annual-build-all" className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" disabled={!pack || !!busy} onClick={() => void download()}>
        <i className="ri-file-zip-line mr-1" />{busy ? `${busy}…` : "Download all reports"}
      </button>
      <button type="button" className="rounded-lg border border-background-300 bg-white px-4 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50" disabled={!!busy} onClick={() => void buildAll(year)}>
        <i className="ri-refresh-line mr-1" />Build again
      </button>
    </div>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}


    <section className="overflow-x-auto rounded-xl border border-background-200 bg-white">
      <table className="w-full min-w-[900px] text-left text-sm">
        {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}
        <thead className="bg-background-100 text-xs uppercase text-foreground-600"><tr><th className="p-2">#</th><th className="p-2">Report</th><th className="p-2">Status</th><th className="p-2">Figures</th><th className="p-2">Deadline</th><th className="p-2">Lodge on</th><th className="p-2" /></tr></thead>
        <tbody>{REPORTS.map((r) => {
          const s = effective(r.key, status?.[r.key]);
          const rows = pack?.details[r.key] ?? [];
          const shown = open === r.key;
          return [<tr key={r.key} className="border-t border-background-100 align-top">
            <td className="p-2 tabular-nums text-foreground-500">{r.no}</td>
            <td className="p-2"><button type="button" className="text-left" aria-expanded={shown} onClick={() => setOpen(shown ? null : r.key)}><p className="font-semibold text-foreground-950 hover:text-primary-700"><i className={`${shown ? "ri-arrow-down-s-line" : "ri-arrow-right-s-line"} mr-1`} />{r.name}</p><p className="text-xs text-foreground-500">{r.to} · {r.format}</p></button></td>
            <td className="p-2">{chip(r.key, s) ?? <span className="text-xs text-foreground-500">{busy ? "Building…" : ""}</span>}</td>
            <td className="p-2"><p>{s?.figures ?? ""}</p>{s?.note ? <p className="text-xs text-foreground-500">{s.note}</p> : null}</td>
            {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}
            <td className="p-2 text-xs">{r.deadline}</td>
            <td className="p-2 text-xs"><a href={r.url} target="_blank" rel="noreferrer" className="font-semibold text-primary-700 hover:underline">{r.portal}</a></td>
            <td className="whitespace-nowrap p-2 text-right"><button type="button" data-testid={`annual-fill-${r.key}`} className={`mr-1 rounded-lg px-3 py-1.5 text-xs font-semibold ${s?.state === "input" && r.key !== "avetmiss" ? "bg-primary-600 text-white hover:bg-primary-700" : "border border-background-300 bg-white text-foreground-800 hover:bg-background-100"}`} onClick={() => setEditing(r.key)}><i className="ri-edit-line mr-1" />{s?.state === "input" && r.key !== "avetmiss" ? "Fill in" : s?.state === "waiting" ? "Enter invoice" : "Check answers"}</button><button type="button" data-testid={`annual-download-${r.key}`} className="rounded-lg border border-background-300 bg-white px-3 py-1.5 text-xs font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50" disabled={!pack || s?.state === "error"} onClick={() => void download(r.key)}><i className="ri-download-2-line mr-1" />Download</button></td>
          </tr>,
          shown ? <tr key={`${r.key}-detail`} className="bg-background-50"><td />
            <td colSpan={6} className="p-2 pb-4">
              {rows.length ? <dl className="grid grid-cols-1 gap-x-6 gap-y-1 text-sm md:grid-cols-2">{rows.map((d, i) => <div key={i} className="flex justify-between gap-3 border-b border-background-100 py-1"><dt className="text-foreground-600">{String(d.item ?? "")}</dt><dd className="text-right font-semibold text-foreground-900">{String(d.value ?? "")}</dd></div>)}</dl> : <p className="text-sm text-foreground-500">{s?.note ?? "No figures yet."}</p>}
              {r.key === "avetmiss" ? <Link to="/admin/lms/avetmiss-reports" className="mt-2 inline-block text-xs font-semibold text-primary-700 hover:underline">Open AVETMISS reports to fix problems</Link> : null}
            </td></tr> : null];
        })}</tbody>
      </table>
    </section>
    {editing ? <AnnualReportInputs year={year} report={editing} name={REPORTS.find((x) => x.key === editing)?.name ?? ""} input={inputs[editing]} ctx={pack ? ctxOf(pack.ctx) : null}
      onClose={() => setEditing(null)} onSaved={(v) => { setInputs((m) => ({ ...m, [editing]: v })); setEditing(null); }} /> : null}
  </div>;
}
