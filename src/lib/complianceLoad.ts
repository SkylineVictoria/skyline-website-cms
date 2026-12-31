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
// COMPLIANCE-NO-MISS: a read that fails is null (shown as "Could not be checked"), never 0
const count = async (q: PromiseLike<{ count: number | null; error: unknown }>): Promise<number | null> => { const r = await q; return r.error ? null : r.count ?? 0; };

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
    // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): the server counts over every student; a failed read is shown as not checked; no configurable value.
    const fx = facts.error ? null : (facts.data as Row | null);
    const n = (k: string): number | null => (fx && fx[k] != null ? Number(fx[k]) : null);
    // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
    const agenciesExpired = await count(supabase.from("agencies").select("id", { count: "exact", head: true }).eq("status", "Active").eq("is_direct", false)
      .or(`agreement_status.neq.signed,agreement_expiry_date.is.null,agreement_expiry_date.lt.${today}`));
    // COMPLIANCE-VALUES: completed students waiting longer than the set days (Compliance > Rules > Issue a certificate within), counted by the server
    // rule-policy: technical compliance-values 2026-12-31 owner (COMPLIANCE-VALUES): display / steps of the compliance values; the database checks the law's limit; no configurable value.
    const certificatesOverdue = n("certificatesOverdue"), certificateDays = n("certificateDays") ?? undefined;
    // every CoE student, counted by the server (no 300 limit): contact details (Std 3.5), emergency contact, under 18, OSHC to course end
    const oshcShort = n("oshcShort"), contactMissing = n("contactMissing"), emergencyMissing = n("emergencyMissing");
    const prismsOverdue = n("prismsOverdue") ?? 0, under18Coe = n("under18Coe") ?? 0;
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
      const since = new Date(`${today}T00:00:00Z`); since.setUTCMonth(since.getUTCMonth() - currencyMonths);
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
      const yearAgo = new Date(`${today}T00:00:00Z`); yearAgo.setUTCFullYear(yearAgo.getUTCFullYear() - 1);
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
    const [{ data: open, failed: casesUnread }, qiSurveysRead, ownPolicy, missingPolicies, policyFacts] = await Promise.all([
      // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
      supabase.from("compliance_cases").select("kind,due_on").eq("status", "open").lt("due_on", today).then((r) => ({ data: r.data, failed: Boolean(r.error) })),
      count(supabase.from("qi_survey_invites").select("id", { count: "exact", head: true }).eq("report_year", year)),
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): the published policy page and the placeholder policy links; no configurable value.
      supabase.from("cms_pages").select("id", { count: "exact", head: true }).eq("slug", "/privacy-policy").eq("status", "Published"),
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): published documents that open the placeholder page; no configurable value.
      supabase.from("cms_documents").select("id", { count: "exact", head: true }).eq("status", "Published").ilike("url", "%under-maintenance%"),
      supabase.rpc("compliance_policy_facts"),
    ]);
    const qiSurveys = qiSurveysRead ?? 0;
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
      agenciesExpired, commissionBanVerified: fx ? fx.onshoreTransferRule === "verified" : null,
      prismsOverdue, certificatesOverdue, certificateDays, under18Coe, avetmissProblems,
      deleteSwitchOn: ruleDel.error ? null : Boolean(ruleDel.data), casesOverdue, qiSurveys, casesUnread,
      // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
      noShows: n("noShows"), resumeDue: n("resumeDue"), usiWaiting: n("usiWaiting"), usiAwarded: n("usiAwarded"), refundsOpen: n("refundsOpen"), refundsOverdue: n("refundsOverdue"),
      // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
      attendanceLow: n("attendanceLow"), progressLow: n("progressLow"), attendanceLimit: n("attendanceLimit") ?? undefined, progressLimit: n("progressLimit") ?? undefined,
      noShowDays: n("noShowDays") ?? undefined, prismsDays: n("prismsDays") ?? undefined, attendanceWarning: n("attendanceWarning"), attendanceWarningLimit: n("attendanceWarningLimit") ?? undefined,
      contactMissing, oshcShort, emergencyMissing, contactOfficer, validationOverdue, trainersNotCurrent, currencyMonths, governance, thirdPartiesOverdue,
      // rule-policy: technical privacy-policy 2026-12-22 owner (PRIVACY-POLICY): link to or display of the privacy policy; no configurable value.
      ownPrivacyPolicy: ownPolicy.error ? null : (ownPolicy.count ?? 0) > 0, policiesMissing: missingPolicies.error ? null : missingPolicies.count ?? 0,
      policyRegister: policyFacts.error ? null : (policyFacts.data as ComplianceFacts["policyRegister"]),
    }).sort((a, b) => STATE_ORDER[a.state] - STATE_ORDER[b.state]);
}
