/**
 * COMPLIANCE-CHECK (owner 2026-12-22, "check all compliance for all and give proper place where to go for all"): every RTO / CRICOS
 * obligation Skyline can see, checked from its own records, with where to go to fix it. Pure: the page fetches the facts.
 * Sources: Standards for RTOs 2025 (Outcome Standards, Compliance Requirements, Credential Policy), ESOS Act 2000 and National Code
 * 2018, Student Identifiers Act 2014, NCVER AVETMISS 8.0 / 8.1, and the 2026 Department of Education instruments.
 */
export type CheckState = "ok" | "fix" | "watch" | "todo";
export interface ComplianceItem { id: string; area: string; rule: string; source: string; state: CheckState; detail: string; go: string; goLabel: string }

export interface ComplianceFacts {
  today: string; year: number;
  provider: { legalName: string; abn: string; rto: string; cricos: string };
  cricosCoursesMissing: string[];          // CRICOS courses without weeks or tuition fee
  peopleInControl: { active: number; declaredThisYear: number };
  agenciesExpired: number;                 // active agencies whose agreement has ended
  // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
  commissionBanVerified: boolean | null;   // ACM rule NC-STD4-ONSHORE-TRANSFER verified
  prismsOverdue: number;                   // open PRISMS / qualification tasks past due
  // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
  certificatesOverdue: number;             // completed over 30 days ago, no award issued
  under18Coe: number;                      // CoE students under 18 today
  avetmissProblems: number | null;         // this year's AVETMISS problems
  deleteSwitchOn: boolean | null;          // testing.allow_delete_students_courses
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// rule-policy: regulatory compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): the obligations, their sources and where each is fixed; source https://www.asqa.gov.au/rtos/2025-standards-rtos and https://www.education.gov.au/esos-framework; no configurable value.
export function complianceItems(f: ComplianceFacts): ComplianceItem[] {
  const p = f.provider;
  const missing = [!p.legalName && "legal name", !p.abn && "ABN", !p.rto && "RTO code", !p.cricos && "CRICOS provider code"].filter(Boolean) as string[];
  const items: ComplianceItem[] = [
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "provider", area: "Registration", rule: "Provider details held by ASQA and CRICOS are accurate and complete", source: "Compliance Requirements 2025; ESOS s19",
      state: missing.length ? "fix" : "ok", detail: missing.length ? `Missing: ${missing.join(", ")}` : `${p.legalName} · ABN ${p.abn} · RTO ${p.rto} · CRICOS ${p.cricos}`, go: "/admin/settings", goLabel: "Settings" },
    { id: "cricos-courses", area: "Registration", rule: "Every CRICOS course shows its duration and tuition fee (written agreement, marketing)", source: "National Code 2018 Std 1 and 3",
      // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
      state: f.cricosCoursesMissing.length ? "fix" : "ok", detail: f.cricosCoursesMissing.length ? `Missing weeks or fee: ${f.cricosCoursesMissing.join(", ")}` : "Every CRICOS course has weeks and fees", go: "/admin/lms/courses", goLabel: "Courses" },
    { id: "fit-proper", area: "Governance", rule: "Every person in control meets the Fit and Proper Person Requirements (declared yearly)", source: "Compliance Requirements 2025 (Fit and Proper Person)",
      state: !f.peopleInControl.active ? "fix" : f.peopleInControl.declaredThisYear < f.peopleInControl.active ? "fix" : "ok",
      detail: !f.peopleInControl.active ? "No people in control recorded" : `${f.peopleInControl.declaredThisYear} of ${f.peopleInControl.active} declared since 1 January ${f.year}`, go: "/admin/lms/annual-reporting", goLabel: "Annual reporting › ADC" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "avetmiss", area: "Reporting", rule: "AVETMISS data is complete and valid (lodged 1 January to 28 February)", source: "NCVER AVETMISS 8.0; National VET Data Policy",
      state: f.avetmissProblems === null ? "watch" : f.avetmissProblems ? "fix" : "ok", detail: f.avetmissProblems === null ? "Could not be checked" : f.avetmissProblems ? `${plural(f.avetmissProblems, "problem")} to fix this year` : "No problems this year", go: "/admin/lms/avetmiss-reports", goLabel: "AVETMISS reports" },
    { id: "annual", area: "Reporting", rule: "The yearly reports and charges (ADC, TPS, QI, agents, ARC, CARC)", source: "ASQA, TPS, Department of Education",
      // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
      state: "watch", detail: "Status per report on Annual reporting", go: "/admin/lms/annual-reporting", goLabel: "Annual reporting" },
    { id: "prisms", area: "CRICOS", rule: "Changes to a student's enrolment reported in PRISMS within 14 days", source: "ESOS s19; National Code Std 9",
      state: f.prismsOverdue ? "fix" : "ok", detail: f.prismsOverdue ? `${plural(f.prismsOverdue, "PRISMS task")} overdue` : "No PRISMS task overdue", go: "/admin", goLabel: "Overview tasks" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "under18", area: "CRICOS", rule: "Under-18 students have approved welfare arrangements (CAAW or parent / relative)", source: "National Code 2018 Std 5",
      state: f.under18Coe ? "watch" : "ok", detail: f.under18Coe ? `${plural(f.under18Coe, "CoE student")} under 18: check each has a welfare arrangement on file` : "No CoE student under 18", go: "/admin/students", goLabel: "Students" },
    { id: "agents", area: "Agents", rule: "Every agency recruiting students has a written agreement in force", source: "National Code 2018 Std 4; ESOS s21B",
      state: f.agenciesExpired ? "fix" : "ok", detail: f.agenciesExpired ? `${plural(f.agenciesExpired, "active agency", "active agencies")} with an ended agreement` : "Every active agency has an agreement in force", go: "/admin/agencies", goLabel: "Agencies" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "commission-ban", area: "Agents", rule: "No commission for a student transferring onshore from another provider (accepted after 31 March 2026)", source: "National Code amendment (education agent commissions) 2026",
      state: f.commissionBanVerified ? "ok" : "fix", detail: f.commissionBanVerified ? "Rule verified; commissions checked automatically" : "Rule not verified yet: every commission is held for a manual decision", go: "/admin/finance/commissions", goLabel: "Commissions › Compliance" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "certificates", area: "Certification", rule: "Certificates issued within 30 calendar days of completion (fees paid)", source: "Credential Policy; ASQA practice guide 2025",
      state: f.certificatesOverdue ? "fix" : "ok", detail: f.certificatesOverdue ? `${plural(f.certificatesOverdue, "completed student")} waiting more than 30 days` : "None overdue", go: "/admin/lms/completion", goLabel: "Completion" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "records", area: "Records", rule: "Student records kept 2 years after they stop; certificate records 30 years", source: "ESOS s21; Compliance Requirements 2025",
      state: f.deleteSwitchOn ? "watch" : "ok", detail: f.deleteSwitchOn ? "Protected: real students with a CoE, certificate or results cannot be deleted. Testing delete is still switched on (turn it off at go-live)" : "Protected: real students with records cannot be deleted", go: "/admin/business-rules", goLabel: "Business rules" },
    // Not built yet (from the compliance audit): shown so nothing is forgotten.
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "transfer", area: "CRICOS", rule: "Transfer restriction: 12 months of the principal course until 30 June 2027 (then 6), release decision in writing with 20 working days to appeal", source: "National Code Std 7 (F2026L01351)",
      state: "watch", detail: "The offer letter and induction say 12 months (6 for a request from 1 July 2027). Record each release decision and its 20-working-day appeal period on the student's record until the release register is built", go: "/admin/students", goLabel: "Students" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "intervention", area: "CRICOS", rule: "Course progress and attendance: intervention strategy, notice and 20 working days to appeal before reporting", source: "National Code Std 8",
      state: "todo", detail: "The 50% / 80% settings exist; intervention tasks are not created yet", go: "/admin/lms/setup-compliance", goLabel: "Compliance settings" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "suspend-cancel", area: "CRICOS", rule: "A provider suspension or cancellation: written notice and 20 working days to appeal first", source: "National Code Std 9",
      state: "todo", detail: "Only payment-plan cancellations have the notice period so far", go: "/admin/lms/enrolments", goLabel: "Enrolments" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "complaints", area: "Students", rule: "Complaints and appeals: start within 10 working days, written outcome, external appeal", source: "National Code Std 10; Outcome Standards 2025",
      state: "todo", detail: "No complaints register yet", go: "/admin/lms/setup-compliance", goLabel: "Compliance settings" },
    { id: "usi", area: "Certification", rule: "No certificate without a verified USI (or a recorded exemption)", source: "Student Identifiers Act 2014 s53",
      state: "ok", detail: "A certificate or statement is refused without a verified USI (or a recorded exemption)", go: "/admin/lms/completion", goLabel: "Completion" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "refunds", area: "Fees", rule: "Refunds: provider default within 14 days; visa refusal refund (less the lesser of 5% or $500)", source: "ESOS Pt 5; refund rules",
      state: "todo", detail: "Refund reasons and due dates are not calculated yet", go: "/admin/finance/payments", goLabel: "Payments" },
    { id: "avetmiss-81", area: "Reporting", rule: "AVETMISS release 8.1 for training from 1 January 2027", source: "NCVER AVETMISS 8.1",
      state: "todo", detail: "Builder is still release 8.0; to be finished before the first 2027 export", go: "/admin/lms/avetmiss-reports", goLabel: "AVETMISS reports" },
  ];
  return items;
}

/** Problems first, then what to watch, what is not built yet, then what is met. */
// rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display order; no configurable value.
export const STATE_ORDER: Record<CheckState, number> = { fix: 0, watch: 1, todo: 2, ok: 3 };
