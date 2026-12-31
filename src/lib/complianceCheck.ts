/**
 * COMPLIANCE-CHECK (owner 2026-12-22, "check all compliance for all and give proper place where to go for all"): every RTO / CRICOS
 * obligation Skyline can see, checked from its own records, with where to go to fix it. Pure: the page fetches the facts.
 * Sources: Standards for RTOs 2025 (Outcome Standards, Compliance Requirements, Credential Policy), ESOS Act 2000 and National Code
 * 2018, Student Identifiers Act 2014, NCVER AVETMISS 8.0 / 8.1, and the 2026 Department of Education instruments.
 */
import { brandText } from "./brandText";
export type CheckState = "ok" | "fix" | "watch" | "todo";
export interface ComplianceItem { id: string; area: string; rule: string; source: string; state: CheckState; detail: string; go: string; goLabel: string }

export interface ComplianceFacts {
  today: string; year: number;
  provider: { legalName: string; abn: string; rto: string; cricos: string };
  cricosCoursesMissing: string[];          // CRICOS courses without weeks or tuition fee
  peopleInControl: { active: number; declaredThisYear: number };
  agenciesExpired: number | null;          // active agencies whose agreement has ended (null: could not be read)
  // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
  commissionBanVerified: boolean | null;   // ACM rule NC-STD4-ONSHORE-TRANSFER verified
  prismsOverdue: number;                   // open PRISMS / qualification tasks past due
  // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
  certificatesOverdue: number | null;      // completed over 30 days ago, no award issued (null: could not be read)
  certificateDays?: number;                // COMPLIANCE-VALUES: the days set on Compliance > Rules (30 by default)
  under18Coe: number;                      // CoE students under 18 today
  avetmissProblems: number | null;         // this year's AVETMISS problems
  deleteSwitchOn: boolean | null;          // testing.allow_delete_students_courses
  // rule-policy: technical compliance-registers 2026-12-22 owner (COMPLIANCE-REGISTERS): open register cases past their due date, per kind; no configurable value.
  casesOverdue: Record<"complaint" | "appeal" | "transfer_release" | "intervention" | "provider_notice" | "data_breach" | "privacy_request" | "critical_incident", number>;
  ownPrivacyPolicy: boolean | null;        // SLIT published its own /privacy-policy page (null: could not be read)
  policiesMissing: number | null;          // published policies whose link opens the "under maintenance" page
  qiSurveys: number;                       // QI survey links created for this year
  // COMPLIANCE-STUDENT-DETAILS (owner 2026-12-23: "Check compliance again ... find and implement it")
  contactMissing?: number | null;          // CoE students without a mobile, email or residential address (National Code Std 3.5)
  oshcShort?: number | null;               // CoE students with no OSHC on file, or cover ending before their course ends
  emergencyMissing?: number | null;        // CoE students without an emergency contact (Std 3.5.2; OVERSEAS-STUDENT-SUPPORT)
  contactOfficer?: boolean | null;         // a student contact officer is named in Settings (Std 6.5)
  // VALIDATION-AND-CURRENCY (owner 2026-12-23): Outcome Standards 2025, Standards 1.5, 3.2 and 3.3
  validationOverdue?: number | null;       // active courses never validated, or last validated over 5 years ago
  trainersNotCurrent?: number | null;      // active trainers without both development kinds within hrms.trainer_currency_months
  currencyMonths?: number;
  // GOVERNANCE-REGISTERS (owner 2026-12-23): Outcome Standards 2025, Standards 4.3 and 4.4
  governance?: { risksOpen: number; risksOverdue: number; declarationsMissing: number; improvementsThisYear: number; improvementsOverdue: number } | null;
  thirdPartiesOverdue?: number | null;          // COMPLIANCE-MODULE section 5: active third parties past their next review
  // COMPLIANCE-MODULE section 2 (owner 2026-12-23): the policy register (compliance_policy_facts); undefined = not loaded (no check shown)
  // COMPLIANCE-NO-MISS (owner 2026-12-31): counted by the server over every student; undefined = not loaded, null = could not be read
  casesUnread?: boolean;                   // the registers could not be read: their checks say so instead of showing OK
  noShows?: number | null;                 // CoE students with no attendance a week after the start and no PRISMS task yet
  resumeDue?: number | null;               // deferred / suspended past the resume date with no task yet
  usiWaiting?: number | null;              // completed students whose certificate would be refused for the USI
  usiAwarded?: number | null;              // awards issued to a student without a verified USI or exemption
  refundsOpen?: number | null; refundsOverdue?: number | null;   // open refunds; those past their deadline
  attendanceLow?: number | null; progressLow?: number | null;    // CoE students under the limits with no open intervention
  attendanceLimit?: number; progressLimit?: number;
  // COMPLIANCE-VALUES-WIRED: the days and the warning limit set on Compliance > Rules, and the students between warning and at risk
  noShowDays?: number; prismsDays?: number; attendanceWarning?: number | null; attendanceWarningLimit?: number;
  policyRegister?: { total: number; current: number; overdue: number; dueSoon: number; noCurrent: number; linkProblems: number } | null;
}

const R = "/admin/lms/compliance-registers";
// COMPLIANCE-MODULE section 5: the registers moved to Compliance › Registers.
const REG = (reg: string) => `/admin/compliance?tab=registers&reg=${reg}`;

/** VALIDATION-AND-CURRENCY: the day a course's next validation is due, five years after the last (Standard 1.5(2)(b)); null if never validated. */
// rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): every training product is validated at least once every five years; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
export function validationDue(last: string | null): string | null {
  if (!last) return null;
  const [y, m, d] = last.split("-").map(Number);
  const due = new Date(Date.UTC(y + 5, m - 1, d));
  return due.toISOString().slice(0, 10);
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
    // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / check counted by the server over every student; no configurable value.
    (() => { const late = f.prismsOverdue, ns = f.noShows ?? 0, rs = f.resumeDue ?? 0; const unread = f.noShows === null || f.resumeDue === null;
      const parts = [late ? `${plural(late, "PRISMS task")} overdue` : "", ns ? `${plural(ns, "CoE student")} with no attendance ${f.noShowDays ?? 7} days after the start and no PRISMS task: open the Qualification and record the no-show` : "", rs ? `${plural(rs, "deferred or suspended student")} past the resume date: resume or extend` : ""].filter(Boolean);
      // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
      return { id: "prisms", area: "CRICOS", rule: `Changes to a student's enrolment reported in PRISMS within ${f.prismsDays ?? 14} days`, source: "ESOS s19; National Code Std 9",
        state: parts.length ? "fix" as const : unread ? "watch" as const : "ok" as const, detail: parts.length ? parts.join("; ") : unread ? "Could not be checked" : "No PRISMS task overdue, no unrecorded no-show, no resume date passed", go: "/admin", goLabel: "Overview tasks" }; })(),
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "under18", area: "CRICOS", rule: "Under-18 students have approved welfare arrangements (CAAW or parent / relative)", source: "National Code 2018 Std 5",
      state: f.under18Coe ? "watch" : "ok", detail: f.under18Coe ? `${plural(f.under18Coe, "CoE student")} under 18: check each has a welfare arrangement on file` : "No CoE student under 18", go: "/admin/students", goLabel: "Students" },
    { id: "agents", area: "Agents", rule: "Every agency recruiting students has a written agreement in force", source: "National Code 2018 Std 4; ESOS s21B",
      state: f.agenciesExpired == null ? "watch" : f.agenciesExpired ? "fix" : "ok", detail: f.agenciesExpired == null ? "Could not be checked" : f.agenciesExpired ? `${plural(f.agenciesExpired, "active agency", "active agencies")} with no signed agreement in force (not signed, no end date, or ended)` : "Every active agency has an agreement in force", go: "/admin/agencies", goLabel: "Agencies" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "commission-ban", area: "Agents", rule: "No commission for a student transferring onshore from another provider (accepted after 31 March 2026)", source: "National Code amendment (education agent commissions) 2026",
      state: f.commissionBanVerified == null ? "watch" : f.commissionBanVerified ? "ok" : "fix", detail: f.commissionBanVerified == null ? "Could not be checked" : f.commissionBanVerified ? "Rule verified; commissions checked automatically" : "Rule not verified yet: every commission is held for a manual decision", go: "/admin/finance/commissions", goLabel: "Commissions › Compliance" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "certificates", area: "Certification", rule: "Certificates issued within 30 calendar days of completion (fees paid)", source: "Credential Policy; ASQA practice guide 2025",
      state: f.certificatesOverdue == null ? "watch" : f.certificatesOverdue ? "fix" : "ok", detail: f.certificatesOverdue == null ? "Could not be checked" : f.certificatesOverdue ? `${plural(f.certificatesOverdue, "completed student")} waiting more than ${f.certificateDays ?? 30} days` : "None overdue", go: "/admin/lms/completion", goLabel: "Certificates" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "records", area: "Records", rule: "Student records kept 2 years after they stop; certificate records 30 years", source: "ESOS s21; Compliance Requirements 2025",
      state: f.deleteSwitchOn ? "watch" : "ok", detail: f.deleteSwitchOn ? "Protected: real students with a CoE, certificate or results cannot be deleted. Testing delete is still switched on (turn it off at go-live)" : "Protected: real students with records cannot be deleted", go: "/admin/business-rules", goLabel: "Business rules" },
    // Registers (COMPLIANCE-REGISTERS): overdue open cases turn these red.
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "transfer", area: "CRICOS", rule: "Transfer restriction: 12 months of the principal course until 30 June 2027 (then 6), release decision in writing with 20 working days to appeal", source: "National Code Std 7 (F2026L01351)",
      state: f.casesOverdue.transfer_release ? "fix" : "ok", detail: f.casesOverdue.transfer_release ? `${plural(f.casesOverdue.transfer_release, "release request")} past its 10 working days` : "Offer letter and induction say 12 months (6 from 1 July 2027); release requests are recorded with their due date and 20-working-day appeal period", go: R, goLabel: "Transfer releases" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "intervention", area: "CRICOS", rule: "Course progress and attendance: intervention strategy, notice and 20 working days to appeal before reporting", source: "National Code Std 8",
      state: f.casesOverdue.intervention ? "fix" : "ok", detail: f.casesOverdue.intervention ? `${plural(f.casesOverdue.intervention, "intervention")} past its due date` : "Interventions are recorded with the notice and 20-working-day appeal period before reporting", go: R, goLabel: "Interventions" },
    // rule-policy: regulatory compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): National Code 2018 Standard 8, course progress and attendance are monitored and an intervention is started; the limits are the college's own (Compliance settings); source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
    ...(f.attendanceLow === undefined && f.progressLow === undefined ? [] : [{ id: "progress", area: "CRICOS", rule: "An overseas student under the attendance or course progress limit has an intervention started", source: "National Code 2018 Std 8",
      state: f.attendanceLow == null || f.progressLow == null ? "watch" as const : f.attendanceLow + f.progressLow ? "fix" as const : f.attendanceWarning ? "watch" as const : "ok" as const,
      // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
      detail: f.attendanceLow == null || f.progressLow == null ? "Could not be checked"
        // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
        : [f.attendanceLow ? `${plural(f.attendanceLow, "CoE student")} under ${f.attendanceLimit ?? 80}% attendance with no open intervention` : "", f.progressLow ? `${plural(f.progressLow, "CoE student")} Not yet competent in ${f.progressLimit ?? 50}% or more of the units finished, with no open intervention` : ""].filter(Boolean).join("; ")
          // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
          || (f.attendanceWarning ? `${plural(f.attendanceWarning, "CoE student")} under the ${f.attendanceWarningLimit ?? 85}% attendance warning, still above ${f.attendanceLimit ?? 80}%: talk to them before they reach the limit`
            : `No CoE student is under ${f.attendanceLimit ?? 80}% attendance or over ${f.progressLimit ?? 50}% Not yet competent without an intervention`), go: R, goLabel: "Interventions" }]),
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "suspend-cancel", area: "CRICOS", rule: "A provider suspension or cancellation: written notice and 20 working days to appeal first", source: "National Code Std 9",
      state: f.casesOverdue.provider_notice ? "fix" : "ok", detail: f.casesOverdue.provider_notice ? `${plural(f.casesOverdue.provider_notice, "notice")} past its 20 working days` : "Each suspension / cancellation notice is recorded with its 20-working-day appeal period", go: R, goLabel: "Provider notices" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "complaints", area: "Students", rule: "Complaints and appeals: start within 10 working days, written outcome, external appeal", source: "National Code Std 10; Outcome Standards 2025",
      state: f.casesOverdue.complaint + f.casesOverdue.appeal ? "fix" : "ok", detail: f.casesOverdue.complaint + f.casesOverdue.appeal ? `${plural(f.casesOverdue.complaint + f.casesOverdue.appeal, "complaint or appeal", "complaints or appeals")} past 10 working days` : "Complaints and appeals are recorded with their 10-working-day start and written outcome", go: REG("complaints"), goLabel: "Complaints" },
    { id: "usi", area: "Certification", rule: "No certificate without a verified USI (or a recorded exemption)", source: "Student Identifiers Act 2014 s53",
      state: f.usiWaiting === null || f.usiAwarded === null ? "watch" : (f.usiAwarded ?? 0) + (f.usiWaiting ?? 0) ? "fix" : "ok",
      detail: f.usiWaiting === null || f.usiAwarded === null ? "Could not be checked"
        : [f.usiAwarded ? `${plural(f.usiAwarded, "student")} with an award issued but no verified USI or exemption: verify the USI now` : "", f.usiWaiting ? `${plural(f.usiWaiting, "completed student")} cannot get a certificate until the USI is verified or an exemption is recorded` : ""].filter(Boolean).join("; ")
          || "A certificate or statement is refused without a verified USI (or a recorded exemption); no completed student is waiting on one", go: "/admin/lms/completion", goLabel: "Certificates" },
    // rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display / check; no configurable value.
    { id: "refunds", area: "Fees", rule: "Refunds: provider default within 14 days; visa refusal refund (less the lesser of 5% or $500)", source: "ESOS Pt 5; refund rules",
      state: f.refundsOverdue === null ? "watch" : f.refundsOverdue ? "fix" : "ok",
      // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
      detail: f.refundsOverdue === null ? "Could not be checked" : f.refundsOverdue ? `${plural(f.refundsOverdue, "refund")} past its deadline: pay or decide it now`
        // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / read-only compliance count; no configurable value.
        : f.refundsOpen ? `${plural(f.refundsOpen, "open refund")}, none past its deadline` : "No open refund is past its deadline; a provider default refund is due within 14 days", go: "/admin/finance/payments", goLabel: "Payments" },
    // rule-policy: regulatory qi-surveys 2026-12-22 owner (QI-SURVEYS): learner and employer QI surveys each year; source https://www.asqa.gov.au/rtos/quality-indicators; no configurable value.
    { id: "qi-surveys", area: "Reporting", rule: "Learner and employer Quality Indicator surveys run every year (summary due 30 June)", source: "ASQA Quality Indicators",
      state: f.qiSurveys ? "ok" : "watch", detail: f.qiSurveys ? `${plural(f.qiSurveys, "survey link")} for ${f.year}` : `No survey links for ${f.year} yet: create them in the QI answers`, go: "/admin/lms/annual-reporting", goLabel: "Annual reporting › QI" },
    // rule-policy: regulatory compliance-student-details 2026-12-23 owner (COMPLIANCE-STUDENT-DETAILS): National Code 2018 Std 3.5, 6.5, 6.8 and visa condition 8501; source https://www.legislation.gov.au/F2017L01182/latest/text and https://immi.homeaffairs.gov.au/visas/getting-a-visa/visa-listing/student-500; no configurable value.
    { id: "contact-details", area: "CRICOS", rule: "Each overseas student's residential address, mobile and email are on file and kept current (changes within 7 days)", source: "National Code 2018 Std 3.5",
      state: f.contactMissing == null ? "watch" : f.contactMissing ? "fix" : "ok", detail: f.contactMissing == null ? "Could not be checked" : f.contactMissing ? `${plural(f.contactMissing, "CoE student")} missing a mobile, email or residential address` : "Every CoE student has a mobile, email and address", go: "/admin/students", goLabel: "Students" },
    { id: "emergency-contact", area: "CRICOS", rule: "Each overseas student's emergency contact is on file", source: "National Code 2018 Std 3.5.2",
      state: f.emergencyMissing == null ? "watch" : f.emergencyMissing ? "fix" : "ok", detail: f.emergencyMissing == null ? "Could not be checked" : f.emergencyMissing ? `${plural(f.emergencyMissing, "CoE student")} without an emergency contact: add it under Edit details on the student` : "Every CoE student has an emergency contact", go: "/admin/students", goLabel: "Students" },
    { id: "oshc", area: "CRICOS", rule: "Overseas students hold health cover (OSHC) for their whole stay", source: "Student visa condition 8501; National Code 2018 Std 2 and 6",
      // rule-policy: regulatory compliance-student-details 2026-12-23 owner (COMPLIANCE-STUDENT-DETAILS): check of National Code Std 3.5 / visa condition 8501; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
      state: f.oshcShort == null ? "watch" : f.oshcShort ? "fix" : "ok", detail: f.oshcShort == null ? "Could not be checked" : f.oshcShort ? `${plural(f.oshcShort, "CoE student")} with no OSHC on file, or cover ending before their course ends: ask for the renewed policy` : "Every CoE student's OSHC runs to their course end", go: "/admin/students", goLabel: "Students" },
    { id: "critical-incidents", area: "CRICOS", rule: "A written record of every critical incident and the action taken, kept 2 years after the student leaves", source: "National Code 2018 Std 6.8",
      // rule-policy: regulatory overseas-student-support 2026-12-23 owner (OVERSEAS-STUDENT-SUPPORT): National Code Std 3.5.2 / 6.5 / 6.8; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
      state: f.casesOverdue.critical_incident ? "fix" : "ok", detail: f.casesOverdue.critical_incident ? `${plural(f.casesOverdue.critical_incident, "critical incident")} without the action taken after 2 working days` : "Critical incidents are recorded with the action taken; records are never deleted", go: R, goLabel: "Critical incidents" },
    { id: "contact-officer", area: "CRICOS", rule: "A named staff member is the official point of contact for overseas students", source: "National Code 2018 Std 6.5",
      state: f.contactOfficer == null ? "watch" : f.contactOfficer ? "ok" : "fix", detail: f.contactOfficer == null ? "Could not be checked" : f.contactOfficer ? "Student contact officer named in Settings" : "Name the student contact officer in Settings › AVETMISS / NCVER", go: "/admin/settings", goLabel: "Settings" },
    // rule-policy: regulatory validation-and-currency 2026-12-23 owner (VALIDATION-AND-CURRENCY): Outcome Standards 2025 Standards 1.5, 3.2 and 3.3; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
    { id: "validation", area: "RTO", rule: "Every course on scope has its assessment validated on time for its risk, and at least once every 5 years", source: "Outcome Standards 2025, Standard 1.5",
      state: f.validationOverdue == null ? "watch" : f.validationOverdue ? "fix" : "ok", detail: f.validationOverdue == null ? "Could not be checked" : f.validationOverdue ? brandText(`${plural(f.validationOverdue, "course")} past the validation due date for its risk, or never validated in Skyline`) : "Every course on scope is validated on time for its risk", go: "/admin/compliance?tab=validation", goLabel: "Validation plan" },
    { id: "trainer-currency", area: "RTO", rule: "Trainers keep current in training and assessment and in their industry", source: "Outcome Standards 2025, Standards 3.2 and 3.3",
      state: f.trainersNotCurrent == null ? "watch" : f.trainersNotCurrent ? "fix" : "ok", detail: f.trainersNotCurrent == null ? "Could not be checked" : f.trainersNotCurrent ? `${plural(f.trainersNotCurrent, "active trainer")} without both a development and an industry-currency activity in ${f.currencyMonths ?? 12} months: add them on the employee page` : `Every active trainer has both within ${f.currencyMonths ?? 12} months`, go: "/admin/staff/employees", goLabel: "Employees" },
    // rule-policy: regulatory governance-registers 2026-12-23 owner (GOVERNANCE-REGISTERS): Outcome Standards 2025 Standards 4.3 and 4.4; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
    { id: "risk-register", area: "RTO", rule: brandText("Risks to students, staff and SLIT are identified, managed and reviewed"), source: "Outcome Standards 2025, Standard 4.3(2)(a)",
      state: f.governance == null ? "watch" : !f.governance.risksOpen || f.governance.risksOverdue ? "fix" : "ok", detail: f.governance == null ? "Could not be checked" : !f.governance.risksOpen ? brandText("No risks recorded: add SLIT's risks to the risk register") : f.governance.risksOverdue ? `${plural(f.governance.risksOverdue, "risk")} past its review date` : `${plural(f.governance.risksOpen, "open risk")}, all reviewed on time`, go: REG("risks"), goLabel: "Risks" },
    { id: "conflicts", area: "RTO", rule: "Conflicts of interest are identified, managed and disclosed", source: "Outcome Standards 2025, Standard 4.3(2)(c)",
      state: f.governance == null ? "watch" : f.governance.declarationsMissing ? "fix" : "ok", detail: f.governance == null ? "Could not be checked" : f.governance.declarationsMissing ? `${plural(f.governance.declarationsMissing, "person in control", "people in control")} without a conflict of interest declaration this year` : "Every person in control has declared this year", go: REG("conflicts"), goLabel: "Conflicts of interest" },
    { id: "improvement", area: "RTO", rule: "Monitoring and feedback lead to recorded improvements", source: "Outcome Standards 2025, Standard 4.4",
      state: f.governance == null ? "watch" : !f.governance.improvementsThisYear || f.governance.improvementsOverdue ? "fix" : "ok", detail: f.governance == null ? "Could not be checked" : !f.governance.improvementsThisYear ? "No improvement raised in the last 12 months: record what feedback and monitoring changed" : f.governance.improvementsOverdue ? `${plural(f.governance.improvementsOverdue, "improvement")} past its due date` : `${plural(f.governance.improvementsThisYear, "improvement")} raised in the last 12 months, none overdue`, go: REG("improvements"), goLabel: "Improvements" },
    // rule-policy: technical compliance-registers 2026-12-23 owner (COMPLIANCE-MODULE): an active third party past its next review date fails the check; no configurable value.
    { id: "third-parties", area: "RTO", rule: brandText("Third parties working for SLIT are monitored and reviewed on time"), source: "Outcome Standards 2025 (third-party arrangements)",
      state: f.thirdPartiesOverdue == null ? "watch" : f.thirdPartiesOverdue ? "fix" : "ok", detail: f.thirdPartiesOverdue == null ? "Could not be checked" : f.thirdPartiesOverdue ? `${plural(f.thirdPartiesOverdue, "third party", "third parties")} past the next review date` : "Every active third party is reviewed on time", go: REG("third-parties"), goLabel: "Third parties" },
    { id: "avetmiss-81", area: "Reporting", rule: "AVETMISS release 8.1 for training from 1 January 2027", source: "NCVER AVETMISS 8.1",
      state: "todo", detail: "Builder is still release 8.0; to be finished before the first 2027 export", go: "/admin/lms/avetmiss-reports", goLabel: "AVETMISS reports" },
    // PRIVACY-REGISTERS + PRIVACY-POLICY: the general laws every Australian CRM is under (Privacy Act 1988, Spam Act 2003).
    // rule-policy: regulatory privacy-policy 2026-12-22 owner (PRIVACY-POLICY): the privacy policy, its automated-decision disclosure and overseas services; source https://www.oaic.gov.au/privacy/australian-privacy-principles; no configurable value.
    { id: "privacy-policy", area: "Privacy", rule: "A current privacy policy is on the website, including decisions made with the help of computer programs (since 10 December 2026)", source: "Privacy Act 1988, APP 1",
      state: f.ownPrivacyPolicy ? "ok" : "watch", detail: f.ownPrivacyPolicy === null ? "Could not be checked" : f.ownPrivacyPolicy ? brandText("SLIT's own policy is published at /privacy-policy") : "The built-in policy is shown at /privacy-policy. Have it reviewed, then publish the approved text as a page with that address", go: "/admin/pages", goLabel: "Pages" },
    // rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): suspected breaches assessed in 30 days; source https://www.oaic.gov.au/privacy/notifiable-data-breaches; no configurable value.
    { id: "data-breach", area: "Privacy", rule: "A suspected data breach is assessed within 30 days; a serious one is reported to the OAIC and the people affected", source: "Privacy Act 1988, Part IIIC",
      state: f.casesOverdue.data_breach ? "fix" : "ok", detail: f.casesOverdue.data_breach ? `${plural(f.casesOverdue.data_breach, "suspected breach", "suspected breaches")} past 30 days` : "No recorded breach is past its 30 days", go: R, goLabel: "Data breaches" },
    // rule-policy: regulatory privacy-registers 2026-12-22 owner (PRIVACY-REGISTERS): access and correction requests answered in 30 days; source https://www.oaic.gov.au/privacy/australian-privacy-principles; no configurable value.
    { id: "privacy-requests", area: "Privacy", rule: "A request to see or correct personal information is answered within 30 days", source: "Privacy Act 1988, APP 12 and 13",
      state: f.casesOverdue.privacy_request ? "fix" : "ok", detail: f.casesOverdue.privacy_request ? `${plural(f.casesOverdue.privacy_request, "privacy request")} past 30 days` : "No recorded request is past its 30 days", go: R, goLabel: "Privacy requests" },
    // rule-policy: regulatory privacy-policy 2026-12-22 owner (PRIVACY-POLICY): overseas services; source https://www.oaic.gov.au/privacy/australian-privacy-principles; no configurable value.
    { id: "overseas", area: "Privacy", rule: "Personal information sent overseas is protected and listed in the privacy policy", source: "Privacy Act 1988, APP 8",
      state: "watch", detail: "Passports and visas may be read by OpenAI in the United States. Keep a signed data agreement with each overseas service, or move document reading to Azure in Australia", go: "/admin/integrations", goLabel: "Integrations" },
    // rule-policy: regulatory privacy-policy 2026-12-22 owner (PRIVACY-POLICY): marketing needs consent and an unsubscribe; source https://www.acma.gov.au/avoid-sending-spam; no configurable value.
    { id: "spam", area: "Messages", rule: brandText("Marketing email and texts need consent, SLIT's name and a working unsubscribe"), source: "Spam Act 2003",
      state: "watch", detail: brandText("Skyline has no unsubscribe link and does not read STOP replies, so use it for service messages only, never promotions"), go: "/admin/communication", goLabel: "Communication Hub" },
    // rule-policy: regulatory privacy-policy 2026-12-22 owner (PRIVACY-POLICY): policies students must be able to read; source https://www.education.gov.au/esos-framework; no configurable value.
    { id: "policies", area: "Students", rule: "Refund, complaints, transfer, deferral and other policies can be read before enrolling", source: "National Code Std 2, 3, 7, 9 and 10; Outcome Standards 2025",
      state: f.policiesMissing === null ? "watch" : f.policiesMissing ? "fix" : "ok", detail: f.policiesMissing === null ? "Could not be checked" : f.policiesMissing ? `${plural(f.policiesMissing, "policy", "policies")} on the website open an "under maintenance" page: upload the real documents` : "Every published policy has a document", go: "/admin/documents", goLabel: "Documents" },
  ];
  if (f.policyRegister !== undefined) {
    const pr = f.policyRegister;
    const P = "/admin/compliance?tab=policies";
    items.push(
      // rule-policy: regulatory compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): policies are approved and reviewed on time; source https://www.legislation.gov.au/F2025L00354/asmade/text; no configurable value.
      { id: "policies-review", area: "Governance", rule: "Every policy is approved and reviewed by its review date", source: "Outcome Standards 2025 (Quality Area 4); National Code 2018",
        state: pr === null ? "watch" : pr.overdue ? "fix" : pr.noCurrent || pr.dueSoon ? "watch" : "ok",
        // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
        detail: pr === null ? "Could not be checked" : pr.overdue ? `${plural(pr.overdue, "policy", "policies")} past the review date`
          // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
          : pr.noCurrent ? `${plural(pr.noCurrent, "policy", "policies")} not approved yet${pr.dueSoon ? `; ${pr.dueSoon} due for review within 30 days` : ""}`
          // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
          : pr.dueSoon ? `${plural(pr.dueSoon, "policy", "policies")} due for review within 30 days` : `All ${pr.current} policies current`, go: P, goLabel: "Policies" },
      // rule-policy: regulatory compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): the website's policy links open the policy in use; source https://www.legislation.gov.au/F2017L01182/latest/text; no configurable value.
      { id: "policy-links", area: "Students", rule: "Every policy link on the website opens the policy that is in use", source: "National Code 2018 Std 2; ESOS Act 2000",
        state: pr === null ? "watch" : pr.linkProblems ? "fix" : "ok",
        // rule-policy: technical compliance-module 2026-12-23 owner (COMPLIANCE-MODULE): fixed value or display; no configurable value.
        detail: pr === null ? "Could not be checked" : pr.linkProblems ? `${plural(pr.linkProblems, "website link")} open a missing file or a retired policy` : "Every website policy link works", go: P, goLabel: "Policies" },
    );
  }
  // COMPLIANCE-NO-MISS: when the registers could not be read, their checks say so; none of them shows OK by default
  // rule-policy: technical compliance-no-miss 2026-12-31 owner (COMPLIANCE-NO-MISS): display / check; no configurable value.
  const CASE_IDS = new Set(["transfer", "intervention", "suspend-cancel", "complaints", "data-breach", "privacy-requests", "critical-incidents"]);
  return f.casesUnread ? items.map((i) => (CASE_IDS.has(i.id) ? { ...i, state: "watch" as const, detail: "Could not be checked" } : i)) : items;
}

/** Problems first, then what to watch, what is not built yet, then what is met. */
// rule-policy: technical compliance-check 2026-12-22 owner (COMPLIANCE-CHECK): display order; no configurable value.
export const STATE_ORDER: Record<CheckState, number> = { fix: 0, watch: 1, todo: 2, ok: 3 };
