/**
 * ANNUAL-REPORTING (owner 2026-12-22, "need to create these all on single click"): one button builds the year's pack for all seven
 * regulator reports / charges on SLIT's annual reporting sheet (AVETMISS, ADC, TPS, QI, agent commissions, ARC, CARC) from Skyline's
 * records and downloads it as one ZIP: a checklist with each deadline and portal, the NAT files, and the figures and evidence CSVs.
 * Read-only: nothing is lodged anywhere; what Skyline does not hold (QI surveys, invoices) is marked "needs input".
 */
import { useState } from "react";
import { supabase } from "@/pages/admin/lib/supabase";
import { avetmissReport } from "@/pages/admin/lib/officeUse";
import { natText, natContactProblems } from "@/lib/avetmissNatText";
import SearchableSelect from "@/components/ui/SearchableSelect";
import { REPORTS, type ReportKey, buildTps, buildCommissions, buildScope, providerOf, providerRows, toCsv, dollars, melDay } from "@/lib/annualReports";

type Row = Record<string, unknown>;
// rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
type Status = { state: "ready" | "input" | "error"; figures: string; note: string };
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

export default function AnnualReportingPage() {
  const thisYear = new Date().getFullYear();
  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): the years offered (last year first, this year and two before); no configurable value.
  const years = [thisYear - 1, thisYear, thisYear - 2, thisYear - 3];
  const [year, setYear] = useState(thisYear - 1);
  const [busy, setBusy] = useState("");
  const [error, setError] = useState("");
  const [status, setStatus] = useState<Partial<Record<ReportKey, Status>> | null>(null);
  const [built, setBuilt] = useState<{ year: number; zip: ArrayBuffer } | null>(null);

  const buildAll = async () => {
    setError(""); setStatus(null); setBuilt(null);
    const from = `${year}-01-01`, to = `${year}-12-31`, today = melDay(new Date().toISOString());
    const { zipSync, strToU8 } = await import("fflate");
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
      try {
        avet = await avetmissReport(from, to);
        const extra = avet.extra ?? { clients: {}, completed: {} };
        for (const nat of NAT) { const f = natText(nat, avet.files[nat] ?? [], extra); files[`01_AVETMISS/${f.name}`] = strToU8(f.text); }
        const problems = [...avet.problems.map((p) => ({ file: p.nat, record: p.key, student: p.studentName ?? "", problem: p.problem })),
          ...natContactProblems(avet.files, extra).map((p) => ({ file: p.nat, record: p.key, student: "", problem: p.problem }))];
        put("01_AVETMISS/problems_to_fix.csv", problems, ["file", "record", "student", "problem"]);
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
        const courses = await all(() => supabase.from("cms_courses").select("id,code,name,archived_at,tga_on_scope,tga_scope_end_date,tga_scope_status,cricos_course_code,cricos_duration_weeks,cricos_tuition_fee,cricos_non_tuition_fee,cricos_total_cost"));
        scope = buildScope(courses, today);
      } catch (e) { st.arc = fail(e); st.carc = fail(e); }
      const invoiceRows = [{ item: "Invoice number", value: "" }, { item: "Amount payable (AUD)", value: "" }, { item: "Due date (from the invoice)", value: "" }, { item: "Payment date", value: "" }, { item: "Receipt reference", value: "" }];
      if (scope) {
        put("06_ARC/summary.csv", [{ item: "RTO number", value: provider.rto }, { item: "Legal name", value: provider.legalName }, { item: "Courses on scope", value: scope.scope.length },
          { item: `Students reported in ${year} (NAT00080)`, value: avet?.counts.NAT00080 ?? "" }, ...invoiceRows], ["item", "value"]);
        put("06_ARC/scope.csv", scope.scope);
        st.arc = { state: "input", figures: `${scope.scope.length} courses on scope, ${avet?.counts.NAT00080 ?? "?"} students`, note: "Pay the ASQA invoice; enter its number, amount and receipt in summary.csv" };
        put("07_CARC/summary.csv", [{ item: "CRICOS provider code", value: provider.cricos }, { item: "CRICOS-registered courses", value: scope.cricos.length },
          // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
          { item: `Overseas students enrolled during ${year}`, value: tps?.overseasStudents ?? "" }, { item: `Overseas students commenced in ${year}`, value: tps?.commenced ?? "" }, ...invoiceRows], ["item", "value"]);
        put("07_CARC/cricos_courses.csv", scope.cricos);
        put("03_TPS/cricos_course_fees.csv", scope.cricos);
        st.carc = { state: "input", figures: `${scope.cricos.length} CRICOS courses, ${tps?.overseasStudents ?? "?"} overseas students`, note: "Pay the Department's invoice; enter its number, amount and receipt in summary.csv" };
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
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        put("05_Agent_commissions/per_agency.csv", c.nil ? [{ agency: "NIL RETURN: no commissions or benefits paid to education agents in this period" }] : c.summary);
        put("05_Agent_commissions/detail.csv", c.detail);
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
      st.adc = { state: "input", figures: provider.legalName || provider.name, note: "The CEO completes ASQA's form (link from ASQA); save its PDF" };

      // 4. QI: Skyline holds no survey responses yet
      put("04_QI/summary_to_complete.csv", [
        { item: `Learners reported in ${year} (NAT00080)`, value: avet?.counts.NAT00080 ?? "" },
        { item: "Learner engagement surveys distributed", value: "" }, { item: "Learner engagement surveys received", value: "" },
        { item: "Employer satisfaction surveys distributed", value: "" }, { item: "Employer satisfaction surveys received", value: "" },
        { item: "Summary of feedback and key findings", value: "" }, { item: "How the feedback improved training, assessment and student services", value: "" },
      ], ["item", "value"]);
      st.qi = { state: "input", figures: `${avet?.counts.NAT00080 ?? "?"} learners`, note: "Skyline does not hold QI survey results: fill summary_to_complete.csv, then the ASQA webform" };

      // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
      put("00_Checklist.csv", REPORTS.map((r) => ({ no: r.no, report: r.name, status: st[r.key]?.state === "ready" ? "Ready" : st[r.key]?.state === "error" ? "Could not be built" : "Needs input",
        // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
        figures: st[r.key]?.figures ?? "", next_step: st[r.key]?.note ?? "", to: r.to, period: r.period, deadline: r.deadline, portal: r.portal, link: r.url, format: r.format })));
      const zipped = zipSync(files);
      const zip = zipped.buffer.slice(zipped.byteOffset, zipped.byteOffset + zipped.byteLength) as ArrayBuffer;
      save(`SLIT_annual_reporting_${year}.zip`, zip, "application/zip");
      setBuilt({ year, zip }); setStatus(st);
    // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
    } catch (e) { setError(e instanceof Error ? e.message : "The pack could not be built."); setStatus(st); }
    finally { setBusy(""); }
  };

  // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value.
  const chip = (s?: Status) => !s ? null : s.state === "ready" ? <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-xs font-semibold text-emerald-800">Ready</span>
    : s.state === "error" ? <span className="rounded-full bg-red-100 px-2 py-0.5 text-xs font-semibold text-red-800">Could not be built</span>
    : <span className="rounded-full bg-amber-100 px-2 py-0.5 text-xs font-semibold text-amber-800">Needs input</span>;

  return <div className="mx-auto max-w-[1500px] space-y-4 pb-12" data-testid="annual-reporting">
    <header>
      <h1 className="font-heading text-2xl font-bold text-foreground-950">Annual reporting</h1>
      {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}
      <p className="text-sm text-foreground-500">All seven yearly reports and charges in one pack: AVETMISS, ASQA declaration, TPS levy, Quality Indicators, agent commissions, ARC and CARC. Built from Skyline&rsquo;s records; you lodge each one on its portal.</p>
    </header>
    <div className="flex flex-wrap items-end gap-2">
      <label className="text-xs font-semibold text-foreground-600">Reporting year
        <SearchableSelect aria-label="Reporting year" className="mt-1 block rounded-lg border border-background-300 bg-white px-3 py-2 text-sm" value={String(year)} onChange={(e) => setYear(Number(e.target.value))}>
          {years.map((y) => <option key={y} value={y}>{y}</option>)}
        </SearchableSelect>
      </label>
      <button type="button" data-testid="annual-build-all" className="rounded-lg bg-primary-600 px-4 py-2 text-sm font-semibold text-white hover:bg-primary-700 disabled:opacity-50" disabled={!!busy} onClick={() => void buildAll()}>
        <i className="ri-file-zip-line mr-1" />{busy ? `${busy}…` : "Build all reports"}
      </button>
      {built ? <button type="button" className="rounded-lg border border-background-300 bg-white px-4 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100" onClick={() => save(`SLIT_annual_reporting_${built.year}.zip`, built.zip, "application/zip")}>
        <i className="ri-download-2-line mr-1" />Download again
      </button> : null}
    </div>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}
    {built ? <p role="status" className="rounded-lg border border-green-200 bg-green-50 px-3 py-2 text-sm text-green-800">SLIT_annual_reporting_{built.year}.zip downloaded: one folder per report, with 00_Checklist.csv listing each deadline and portal.</p> : null}

    <section className="overflow-x-auto rounded-xl border border-background-200 bg-white">
      <table className="w-full min-w-[900px] text-left text-sm">
        {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}
        <thead className="bg-background-100 text-xs uppercase text-foreground-600"><tr><th className="p-2">#</th><th className="p-2">Report</th><th className="p-2">Status</th><th className="p-2">Figures</th><th className="p-2">Deadline</th><th className="p-2">Lodge on</th></tr></thead>
        <tbody>{REPORTS.map((r) => {
          const s = status?.[r.key];
          return <tr key={r.key} className="border-t border-background-100 align-top">
            <td className="p-2 tabular-nums text-foreground-500">{r.no}</td>
            <td className="p-2"><p className="font-semibold text-foreground-950">{r.name}</p><p className="text-xs text-foreground-500">{r.to} · {r.format}</p></td>
            <td className="p-2">{chip(s) ?? <span className="text-xs text-foreground-400">Not built</span>}</td>
            <td className="p-2"><p>{s?.figures ?? ""}</p>{s?.note ? <p className="text-xs text-foreground-500">{s.note}</p> : null}</td>
            {/* // rule-policy: technical annual-reporting 2026-12-22 owner (ANNUAL-REPORTING): display / design data; no configurable value. */}
            <td className="p-2 text-xs">{r.deadline}</td>
            <td className="p-2 text-xs"><a href={r.url} target="_blank" rel="noreferrer" className="font-semibold text-primary-700 hover:underline">{r.portal}</a></td>
          </tr>;
        })}</tbody>
      </table>
    </section>
  </div>;
}
