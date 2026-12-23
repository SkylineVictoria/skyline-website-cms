/**
 * COMPLIANCE-CHECK (owner 2026-12-22) / COMPLIANCE-MODULE section 1 (owner 2026-12-23): reads every fact the compliance check needs
 * from Skyline's records and returns the checked items, problems first. Shared by Compliance › Overview (and anything else that shows
 * the check). Read-only.
 */
import { supabase } from "@/pages/admin/lib/supabase";
import { avetmissReport } from "@/pages/admin/lib/officeUse";
import { natContactProblems } from "@/lib/avetmissNatText";
import { providerOf, melDay } from "@/lib/annualReports";
import { fitProperEvidence, type PersonInControl } from "@/lib/annualReportInputs";
import { complianceItems, validationDue, STATE_ORDER, type ComplianceItem, type ComplianceFacts } from "@/lib/complianceCheck";
import { ruleNumber } from "@/lib/businessRules";

type ComplianceFactsGovernance = ComplianceFacts["governance"];
type Row = Record<string, unknown>;
const count = async (q: PromiseLike<{ count: number | null; error: unknown }>) => { const r = await q; return r.error ? 0 : r.count ?? 0; };

export async function loadComplianceItems(): Promise<ComplianceItem[]> {
    const today = melDay(new Date().toISOString()), year = Number(today.slice(0, 4));
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): certificates are due 30 calendar days after completion (Credential Policy); no configurable value.
    const d30 = new Date(Date.parse(`${today}T00:00:00Z`) - 30 * 86400000).toISOString().slice(0, 10);
    const [{ data: settings }, { data: courses }, { data: people }, facts, ruleDel] = await Promise.all([
      supabase.from("cms_settings").select("*").eq("id", 1).maybeSingle(),
      supabase.from("cms_courses").select("code,cricos,cricos_registered,cricos_provider_code,cricos_duration_weeks,cricos_tuition_fee,archived_at").is("archived_at", null),
      supabase.from("persons_in_control").select("id,full_name,role,declared_on,active"),
      // COMPLIANCE-FACTS: the onshore-transfer commission rule and OSHC to course end, from tables staff cannot open themselves.
      supabase.rpc("compliance_check_facts"),
      // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed mapping or display; no configurable value.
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
    const oshcShort: number | null = facts.error ? null : Number((facts.data as Row | null)?.oshcShort ?? 0);
    let contactMissing: number | null = null, emergencyMissing: number | null = null;
    try {
      // rule-policy: regulatory compliance-student-details 2026-12-23 owner (COMPLIANCE-STUDENT-DETAILS): CoE students checked for contact details; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
      const { data: coeRows, error: ce } = await supabase.from("intake_enrolments").select("student_id").is("archived_at", null).not("coe_number", "is", null).limit(2000);
      if (ce) throw ce;
      const rows = (coeRows ?? []) as Row[];
      const sIds = [...new Set(rows.map((r) => String(r.student_id)))].slice(0, 300);
      // rule-policy: regulatory compliance-student-details 2026-12-23 owner (COMPLIANCE-STUDENT-DETAILS): check of National Code Std 3.5; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
      const { data: st, error: se } = sIds.length ? await supabase.from("enrollment_students").select("id,phone,email,address_street_name,emergency_contact_name,emergency_contact_phone").in("id", sIds) : { data: [], error: null };
      if (se) throw se;
      const blank = (v: unknown) => !String(v ?? "").trim();
      contactMissing = ((st ?? []) as Row[]).filter((x) => blank(x.phone) || blank(x.email) || blank(x.address_street_name)).length;
      emergencyMissing = ((st ?? []) as Row[]).filter((x) => blank(x.emergency_contact_name) || blank(x.emergency_contact_phone)).length;
    } catch { contactMissing = null; emergencyMissing = null; }
    // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): National Code Std 3.5.2 / 6.5 / 6.8; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
    const officer = await supabase.from("cms_settings").select("student_contact_officer_name").limit(1).maybeSingle();
    const contactOfficer = officer.error ? null : Boolean(String((officer.data as Row | null)?.student_contact_officer_name ?? "").trim());
    // VALIDATION-AND-CURRENCY: courses past their 5-yearly validation; active trainers without recent development of both kinds.
    let validationOverdue: number | null = null, trainersNotCurrent: number | null = null;
    const currencyMonths = ruleNumber("hrms.trainer_currency_months", 12);
    try {
      const [vc, vv, tc, vs] = await Promise.all([
        supabase.from("cms_courses").select("id").is("archived_at", null),
        // rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): Outcome Standards 2025 Standards 1.5 / 3.2 / 3.3; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
        supabase.from("assessment_validations").select("course_id,validated_on").order("validated_on", { ascending: false }).limit(5000),
        supabase.rpc("trainer_currency_status"),
        // COMPLIANCE-MODULE section 6: the validation plan's risk-based due dates (null for anyone who cannot read Compliance).
        supabase.rpc("compliance_validation_summary"),
      ]);
      if (vc.error || vv.error || tc.error) throw vc.error ?? vv.error ?? tc.error;
      const last = new Map<string, string>();
      for (const r of (vv.data ?? []) as Row[]) if (!last.has(String(r.course_id))) last.set(String(r.course_id), String(r.validated_on));
      const plan = vs.error ? null : (vs.data as { overdue?: number } | null);
      validationOverdue = typeof plan?.overdue === "number" ? plan.overdue
        : ((vc.data ?? []) as Row[]).filter((c) => { const due = validationDue(last.get(String(c.id)) ?? null); return !due || due < today; }).length;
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
    // COMPLIANCE-MODULE section 5: active third parties past their next review (the register's own counts).
    const regSum = await supabase.rpc("compliance_register_summary");
    const thirdPartiesOverdue = regSum.error ? null : Number(((regSum.data as Row | null)?.thirdParties as Row | null)?.overdue ?? 0);
    const [{ data: open }, qiSurveys, ownPolicy, missingPolicies, policyFacts] = await Promise.all([
      supabase.from("compliance_cases").select("kind,due_on").eq("status", "open").lt("due_on", today),
      count(supabase.from("qi_survey_invites").select("id", { count: "exact", head: true }).eq("report_year", year)),
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): the published policy page and the placeholder policy links; no configurable value.
      supabase.from("cms_pages").select("id", { count: "exact", head: true }).eq("slug", "/privacy-policy").eq("status", "Published"),
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): published documents that open the placeholder page; no configurable value.
      supabase.from("cms_documents").select("id", { count: "exact", head: true }).eq("status", "Published").ilike("url", "%under-maintenance%"),
      supabase.rpc("compliance_policy_facts"),
    ]);
    const casesOverdue = { complaint: 0, appeal: 0, transfer_release: 0, intervention: 0, provider_notice: 0, data_breach: 0, privacy_request: 0, critical_incident: 0 };
    for (const r of (open ?? []) as Row[]) { const k = String(r.kind) as keyof typeof casesOverdue; if (k in casesOverdue) casesOverdue[k] += 1; }
    let avetmissProblems: number | null = null;
    try {
      const r = await avetmissReport(`${year}-01-01`, `${year}-12-31`);
      avetmissProblems = r.problems.length + natContactProblems(r.files, r.extra ?? { clients: {}, completed: {} }).length;
    } catch { avetmissProblems = null; }
    return complianceItems({
      today, year, provider,
      cricosCoursesMissing: cricos.filter((c) => !Number(c.cricos_duration_weeks) || !Number(c.cricos_tuition_fee)).map((c) => String(c.code)),
      peopleInControl: { active: active.length, declaredThisYear: fp.ok ? active.length : active.filter((p) => p.declared_on && p.declared_on >= `${year}-01-01`).length },
      // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
      agenciesExpired, commissionBanVerified: facts.error ? null : (facts.data as Row | null)?.onshoreTransferRule === "verified",
      prismsOverdue, certificatesOverdue, under18Coe, avetmissProblems,
      deleteSwitchOn: ruleDel.error ? null : Boolean(ruleDel.data), casesOverdue, qiSurveys,
      contactMissing, oshcShort, emergencyMissing, contactOfficer, validationOverdue, trainersNotCurrent, currencyMonths, governance, thirdPartiesOverdue,
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): link to or display of the privacy policy; no configurable value.
      ownPrivacyPolicy: ownPolicy.error ? null : (ownPolicy.count ?? 0) > 0, policiesMissing: missingPolicies.error ? null : missingPolicies.count ?? 0,
      policyRegister: policyFacts.error ? null : (policyFacts.data as ComplianceFacts["policyRegister"]),
    }).sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]);
}
