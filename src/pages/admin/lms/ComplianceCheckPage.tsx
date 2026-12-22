/**
 * COMPLIANCE-CHECK (owner 2026-12-22, "check all compliance for all and give proper place where to go for all"): Reports › Compliance
 * check lists every obligation Skyline can see, checked from its records when the page opens, problems first, each with a button to
 * the screen where it is fixed. Read-only.
 */
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import { supabase } from "@/pages/admin/lib/supabase";
import { avetmissReport } from "@/pages/admin/lib/officeUse";
import { natContactProblems } from "@/lib/avetmissNatText";
import { providerOf, melDay } from "@/lib/annualReports";
import { fitProperEvidence, type PersonInControl } from "@/lib/annualReportInputs";
import { complianceItems, validationDue, STATE_ORDER, type ComplianceItem, type CheckState, type ComplianceFacts } from "@/lib/complianceCheck";
type ComplianceFactsGovernance = ComplianceFacts["governance"];
import { ruleNumber } from "@/lib/businessRules";

type Row = Record<string, unknown>;
// rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display; no configurable value.
const PILL: Record<CheckState, [string, string]> = {
  fix: ["Fix now", "bg-red-100 text-red-800"], watch: ["Check", "bg-amber-100 text-amber-800"],
  todo: ["Not built yet", "bg-background-100 text-foreground-700"], ok: ["Met", "bg-emerald-100 text-emerald-800"],
};
const count = async (q: PromiseLike<{ count: number | null; error: unknown }>) => { const r = await q; return r.error ? 0 : r.count ?? 0; };

export default function ComplianceCheckPage() {
  const [items, setItems] = useState<ComplianceItem[] | null>(null);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);

  const check = useCallback(async () => {
    setBusy(true); setError("");
    try {
      const today = melDay(new Date().toISOString()), year = Number(today.slice(0, 4));
      // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): certificates are due 30 calendar days after completion (Credential Policy); no configurable value.
      const d30 = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
      const [{ data: settings }, { data: courses }, { data: people }, { data: rule }, ruleDel] = await Promise.all([
        supabase.from("cms_settings").select("*").eq("id", 1).maybeSingle(),
        supabase.from("cms_courses").select("code,cricos,cricos_registered,cricos_provider_code,cricos_duration_weeks,cricos_tuition_fee,archived_at").is("archived_at", null),
        supabase.from("persons_in_control").select("id,full_name,role,declared_on,active"),
        // rule-policy: regulatory compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): the onshore-transfer commission ban rule in ACM; source https://www.asqa.gov.au/rtos/2025-standards-rtos and https://www.education.gov.au/esos-framework; no configurable value.
        supabase.from("acm_regulatory_rules").select("verification_status").eq("rule_code", "NC-STD4-ONSHORE-TRANSFER").order("version", { ascending: false }).limit(1).maybeSingle(),
        supabase.rpc("rule_bool", { p_id: "testing.allow_delete_students_courses", p_default: false }),
      ]);
      const provider = providerOf(settings as Row | null);
      const cricos = ((courses ?? []) as Row[]).filter((c) => c.cricos_registered === true || String(c.cricos ?? "").trim());
      if (!provider.cricos) provider.cricos = String(cricos.find((c) => c.cricos_provider_code)?.cricos_provider_code ?? "");
      const pic = (people ?? []) as PersonInControl[];
      const active = pic.filter((p) => p.active);
      const fp = fitProperEvidence(pic, year);
      const [agenciesExpired, prismsOverdue, certificatesOverdue] = await Promise.all([
        // rule-policy: regulatory compliance-agents 2026-12-22 owner (COMPLIANCE-AGENTS): an active recruiting agency (not SLIT's direct students) with no signed agreement in force (none signed, no end date, or ended); source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
        count(supabase.from("agencies").select("id", { count: "exact", head: true }).eq("status", "Active").eq("is_direct", false)
          .or(`agreement_status.neq.signed,agreement_expiry_date.is.null,agreement_expiry_date.lt.${today}`)),
        // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): an open task past its due date; no configurable value.
        count(supabase.from("qualification_tasks").select("id", { count: "exact", head: true }).eq("status", "open").lt("due_on", today)),
        count(supabase.from("intake_enrolments").select("id", { count: "exact", head: true }).is("archived_at", null).is("award_issued_date", null).lt("actual_completion_date", d30)),
      ]);
      // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
      const { data: coe } = await supabase.from("intake_enrolments").select("student_id").is("archived_at", null).not("coe_number", "is", null).limit(2000);
      const ids = [...new Set(((coe ?? []) as Row[]).map((r) => String(r.student_id)))];
      // rule-policy: regulatory compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): under 18 = born less than 18 years before today; source https://www.asqa.gov.au/rtos/2025-standards-rtos and https://www.education.gov.au/esos-framework; no configurable value.
      const adult = `${year - 18}${today.slice(4)}`;
      const under18Coe = ids.length ? await count(supabase.from("enrollment_students").select("id", { count: "exact", head: true }).in("id", ids.slice(0, 300)).gt("date_of_birth", adult)) : 0;
      // COMPLIANCE-STUDENT-DETAILS: contact details (Std 3.5) and OSHC to course end (visa condition 8501) for active CoE students.
      let contactMissing: number | null = null, oshcShort: number | null = null, emergencyMissing: number | null = null;
      try {
        // rule-policy: regulatory compliance-student-details 2026-12-23 owner (COMPLIANCE-STUDENT-DETAILS): CoE students checked for contact details and OSHC; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
        const { data: coeRows, error: ce } = await supabase.from("intake_enrolments").select("id,student_id,application_id,expected_end_date,course_end_date").is("archived_at", null).not("coe_number", "is", null).limit(2000);
        if (ce) throw ce;
        const rows = (coeRows ?? []) as Row[];
        const sIds = [...new Set(rows.map((r) => String(r.student_id)))].slice(0, 300);
        const aIds = [...new Set(rows.map((r) => r.application_id).filter(Boolean).map(String))].slice(0, 300);
        const [{ data: st, error: se }, { data: ind, error: ie }] = await Promise.all([
          // rule-policy: regulatory compliance-student-details 2026-12-23 owner (COMPLIANCE-STUDENT-DETAILS): check of National Code Std 3.5 / visa condition 8501; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
          sIds.length ? supabase.from("enrollment_students").select("id,phone,email,address_street_name,emergency_contact_name,emergency_contact_phone").in("id", sIds) : Promise.resolve({ data: [], error: null }),
          aIds.length ? supabase.from("application_induction_submissions").select("application_id,oshc_expiry").in("application_id", aIds) : Promise.resolve({ data: [], error: null }),
        ]);
        if (se || ie) throw se ?? ie;
        const blank = (v: unknown) => !String(v ?? "").trim();
        contactMissing = ((st ?? []) as Row[]).filter((x) => blank(x.phone) || blank(x.email) || blank(x.address_street_name)).length;
        emergencyMissing = ((st ?? []) as Row[]).filter((x) => blank(x.emergency_contact_name) || blank(x.emergency_contact_phone)).length;
        const cover = new Map<string, string>();
        for (const x of (ind ?? []) as Row[]) { const d = String(x.oshc_expiry ?? ""); const k = String(x.application_id); if (d && d > (cover.get(k) ?? "")) cover.set(k, d); }
        oshcShort = rows.filter((r) => { const ends = String(r.expected_end_date ?? r.course_end_date ?? ""); const c = cover.get(String(r.application_id ?? "")); return !c || (!!ends && c < ends); }).length;
      } catch { contactMissing = null; oshcShort = null; emergencyMissing = null; }
      // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): National Code Std 3.5.2 / 6.5 / 6.8; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
      const officer = await supabase.from("cms_settings").select("student_contact_officer_name").limit(1).maybeSingle();
      const contactOfficer = officer.error ? null : Boolean(String((officer.data as Row | null)?.student_contact_officer_name ?? "").trim());
      // VALIDATION-AND-CURRENCY: courses past their 5-yearly validation; active trainers without recent development of both kinds.
      let validationOverdue: number | null = null, trainersNotCurrent: number | null = null;
      const currencyMonths = ruleNumber("hrms.trainer_currency_months", 12);
      try {
        const [vc, vv, tc] = await Promise.all([
          supabase.from("cms_courses").select("id").is("archived_at", null),
          // rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): Outcome Standards 2025 Standards 1.5 / 3.2 / 3.3; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
          supabase.from("assessment_validations").select("course_id,validated_on").order("validated_on", { ascending: false }).limit(5000),
          supabase.rpc("trainer_currency_status"),
        ]);
        if (vc.error || vv.error || tc.error) throw vc.error ?? vv.error ?? tc.error;
        const last = new Map<string, string>();
        for (const r of (vv.data ?? []) as Row[]) if (!last.has(String(r.course_id))) last.set(String(r.course_id), String(r.validated_on));
        validationOverdue = ((vc.data ?? []) as Row[]).filter((c) => { const due = validationDue(last.get(String(c.id)) ?? null); return !due || due < today; }).length;
        const since = new Date(`${today}T00:00:00`); since.setMonth(since.getMonth() - currencyMonths);
        const cut = since.toISOString().slice(0, 10);
        trainersNotCurrent = ((tc.data ?? []) as Row[]).filter((t) => !t.last_vet_pd || String(t.last_vet_pd) < cut || !t.last_industry || String(t.last_industry) < cut).length;
      } catch { validationOverdue = null; trainersNotCurrent = null; }
      // GOVERNANCE-REGISTERS: risks reviewed on time, a yearly declaration per person in control, improvements in the last 12 months.
      let governance: ComplianceFactsGovernance = null;
      try {
        // rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): Outcome Standards 2025 Standards 4.3 / 4.4; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
        const { data: gi, error: ge } = await supabase.from("governance_items").select("kind,status,raised_on,review_due_on,due_on,person_name").limit(5000);
        if (ge) throw ge;
        const g = (gi ?? []) as Row[];
        const yearAgo = new Date(`${today}T00:00:00`); yearAgo.setFullYear(yearAgo.getFullYear() - 1);
        const ya = yearAgo.toISOString().slice(0, 10);
        const declared = new Set(g.filter((x) => x.kind === "conflict_of_interest" && String(x.raised_on) >= `${year}-01-01`).map((x) => String(x.person_name ?? "").trim().toLowerCase()));
        governance = {
          // rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): Outcome Standards 2025 Standards 4.3 / 4.4; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
          risksOpen: g.filter((x) => x.kind === "risk" && x.status === "open").length,
          risksOverdue: g.filter((x) => x.kind === "risk" && x.status === "open" && x.review_due_on && String(x.review_due_on) < today).length,
          declarationsMissing: active.filter((p) => !declared.has(String(p.full_name ?? "").trim().toLowerCase())).length,
          improvementsThisYear: g.filter((x) => x.kind === "improvement" && String(x.raised_on) >= ya).length,
          // rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): Outcome Standards 2025 Standards 4.3 / 4.4; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
          improvementsOverdue: g.filter((x) => x.kind === "improvement" && x.status === "open" && x.due_on && String(x.due_on) < today).length,
        };
      } catch { governance = null; }
      const [{ data: open }, qiSurveys, ownPolicy, missingPolicies] = await Promise.all([
        supabase.from("compliance_cases").select("kind,due_on").eq("status", "open").lt("due_on", today),
        count(supabase.from("qi_survey_invites").select("id", { count: "exact", head: true }).eq("report_year", year)),
        // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): the published policy page and the placeholder policy links; no configurable value.
        supabase.from("cms_pages").select("id", { count: "exact", head: true }).eq("slug", "/privacy-policy").eq("status", "Published"),
        // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): published documents that open the placeholder page; no configurable value.
        supabase.from("cms_documents").select("id", { count: "exact", head: true }).eq("status", "Published").ilike("url", "%under-maintenance%"),
      ]);
      const casesOverdue = { complaint: 0, appeal: 0, transfer_release: 0, intervention: 0, provider_notice: 0, data_breach: 0, privacy_request: 0, critical_incident: 0 };
      for (const r of (open ?? []) as Row[]) { const k = String(r.kind) as keyof typeof casesOverdue; if (k in casesOverdue) casesOverdue[k] += 1; }
      let avetmissProblems: number | null = null;
      try {
        const r = await avetmissReport(`${year}-01-01`, `${year}-12-31`);
        avetmissProblems = r.problems.length + natContactProblems(r.files, r.extra ?? { clients: {}, completed: {} }).length;
      } catch { avetmissProblems = null; }
      setItems(complianceItems({
        today, year, provider,
        cricosCoursesMissing: cricos.filter((c) => !Number(c.cricos_duration_weeks) || !Number(c.cricos_tuition_fee)).map((c) => String(c.code)),
        peopleInControl: { active: active.length, declaredThisYear: fp.ok ? active.length : active.filter((p) => p.declared_on && p.declared_on >= `${year}-01-01`).length },
        // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
        agenciesExpired, commissionBanVerified: rule ? (rule as Row).verification_status === "verified" : null,
        prismsOverdue, certificatesOverdue, under18Coe, avetmissProblems,
        deleteSwitchOn: ruleDel.error ? null : Boolean(ruleDel.data), casesOverdue, qiSurveys,
        contactMissing, oshcShort, emergencyMissing, contactOfficer, validationOverdue, trainersNotCurrent, currencyMonths, governance,
        // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): link to or display of the privacy policy; no configurable value.
        ownPrivacyPolicy: ownPolicy.error ? null : (ownPolicy.count ?? 0) > 0, policiesMissing: missingPolicies.error ? null : missingPolicies.count ?? 0,
      }).sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]));
    } catch (e) { setError(e instanceof Error ? e.message : "The check could not be run."); }
    finally { setBusy(false); }
  }, []);
  useEffect(() => { void check(); }, [check]);

  const counts = (items ?? []).reduce<Record<CheckState, number>>((m, i) => ({ ...m, [i.state]: m[i.state] + 1 }), { fix: 0, watch: 0, todo: 0, ok: 0 });
  return <div className="mx-auto max-w-[1300px] space-y-4 pb-12" data-testid="compliance-check">
    <header className="flex flex-wrap items-end justify-between gap-2">
      <div>
        <h1 className="font-heading text-2xl font-bold text-foreground-950">Compliance check</h1>
        <p className="text-sm text-foreground-500">Every RTO, CRICOS, privacy and messaging obligation Skyline can see, checked from its records. Fix the red ones first; each has a button to the right screen.</p>
      </div>
      <button type="button" disabled={busy} onClick={() => void check()} className="rounded-lg border border-background-300 bg-white px-4 py-2 text-sm font-semibold text-foreground-800 hover:bg-background-100 disabled:opacity-50"><i className="ri-refresh-line mr-1" />{busy ? "Checking…" : "Check again"}</button>
    </header>
    {error ? <p role="alert" className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-sm text-red-700">{error}</p> : null}
    {items ? <div className="flex flex-wrap gap-2 text-xs font-semibold">
      {(Object.keys(PILL) as CheckState[]).map((k) => <span key={k} className={`rounded-full px-3 py-1 ${PILL[k][1]}`}>{counts[k]} {PILL[k][0].toLowerCase()}</span>)}
    </div> : <p className="text-sm text-foreground-500">Checking…</p>}
    {items ? <ul className="divide-y divide-background-100 rounded-xl border border-background-200 bg-white">
      {items.map((i) => <li key={i.id} data-testid={`compliance-${i.id}`} className="flex flex-wrap items-start gap-3 px-4 py-3">
        {/* PHONE-ROWS (owner screenshot 2026-12-22): on a narrow screen the text keeps at least 14rem and the button wraps below it, never over it. */}
        <span className={`mt-0.5 w-28 shrink-0 rounded-full px-2 py-0.5 text-center text-xs font-semibold ${PILL[i.state][1]}`}>{PILL[i.state][0]}</span>
        <div className="min-w-0 flex-1 basis-56">
          <p className="text-sm font-semibold text-foreground-950">{i.rule}</p>
          <p className="text-sm text-foreground-700">{i.detail}</p>
          <p className="text-xs text-foreground-500">{i.area} · {i.source}</p>
        </div>
        <Link to={i.go} className={`ml-auto max-w-full shrink-0 rounded-lg px-3 py-1.5 text-xs font-semibold ${i.state === "fix" ? "bg-primary-600 text-white hover:bg-primary-700" : "border border-background-300 bg-white text-foreground-800 hover:bg-background-100"}`}>Go to {i.goLabel}<i className="ri-arrow-right-line ml-1" /></Link>
      </li>)}
    </ul> : null}
  </div>;
}
