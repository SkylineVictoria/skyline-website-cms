// POLICIES-NEEDED (owner 2026-12-28) and POLICY-CATALOGUE (owner 2026-12-29, "SLIT, Complete Forms and Policies Management" section 3):
// the policies the college is expected to have, by department (A to I), the forms that go with each, and what the AI is asked to write.
// Department I holds conditional policies: they count only once the college confirms it offers that service.
// rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): the catalogue of policies and forms the college needs; display only.
export type Need = { name: string; why: string; match: string[]; forms: string[]; dept: string; only?: string };
type Row = [string, string[], string, string[], string?];
function dept(code: string, label: string, rows: Row[]): { code: string; group: string; list: Need[] } {
  return { code, group: label, list: rows.map(([name, forms, why, match, only]) => ({ name, forms, why, match, dept: label, ...(only ? { only } : {}) })) };
}
export const POLICIES_NEEDED: Array<{ code: string; group: string; list: Need[] }> = [
  dept("A", "Admissions", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Admissions and Enrolment Policy", ["Application for enrolment", "Eligibility checklist"], "Who can enrol and how (National Code Standards 2 and 3; Standards for RTOs 2025).", ["admission", "enrolment policy"]],
    ["Pre-training Review Policy", ["Pre-training interview", "Course suitability assessment"], "Checking each course suits the student before they enrol.", ["pre-training", "pre training"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Language, Literacy, Numeracy and Digital Policy", ["LLND assessment"], "Checking a student can cope with the course before they start (Standards for RTOs 2025).", ["llnd", "literacy", "numeracy"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["English Language Entry Requirements Policy", ["English proficiency assessment", "Exemption review"], "The English level a student needs to start, and who may be exempt.", ["english language", "english entry"]],
    ["Student Written Agreement Policy", ["Offer acceptance", "Declarations", "Written agreement acceptance"], "What the written agreement covers and how the student accepts it.", ["written agreement"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["USI and Identification Policy", ["USI consent", "Identity verification", "Exemption record"], "Collecting and checking every student's USI (Student Identifiers Act 2014).", ["usi", "unique student identifier", "identification"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Visa and CoE Management Policy", ["Visa verification", "OSHC details", "CoE request and extension"], "Checking visas and health cover, and issuing and extending CoEs.", ["visa", "coe management"]],
    ["Student Information Policy", ["Personal details update", "Emergency contact update", "Name change"], "Keeping a student's personal and contact details up to date.", ["student information", "personal details"]],
  ]),
  dept("B", "Student Services", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Student Orientation Policy", ["Orientation checklist and acknowledgement"], "What every new student is shown and told when they start.", ["orientation"]],
    ["Student Support and Welfare Policy", ["Support request", "Referral", "Individual support plan"], "The help students get with study and life in Australia (National Code Standard 6; Standards for RTOs 2025).", ["support", "wellbeing", "welfare policy"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Disability and Reasonable Adjustment Policy", ["Adjustment request and support plan"], "How a student asks for, and gets, reasonable adjustments.", ["disability", "reasonable adjustment", "access and equity"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Diversity and Inclusion Policy", ["Discrimination report"], "Fair treatment of every student, and how discrimination is reported.", ["diversity", "inclusion"]],
    ["Student Code of Conduct", ["Code of conduct acknowledgement", "Misconduct report"], "How students are expected to behave and what happens if they do not.", ["student code of conduct", "student conduct"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Bullying and Harassment Policy", ["Confidential complaint", "Incident report"], "Preventing bullying and harassment, and how a report is handled.", ["bullying", "harassment"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Complaints and Appeals Policy", ["Complaint", "Appeal", "Investigation and outcome"], "How a student complains or appeals and gets an answer (National Code Standard 10; Standards for RTOs 2025).", ["complaint", "appeal"]],
    ["Critical Incident Management Policy", ["Incident report", "Response and follow-up"], "What staff do when something serious happens to a student (National Code Standard 6).", ["critical incident"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Attendance and Leave Policy", ["Leave application", "Absence explanation"], "Attendance expected and what happens when it drops (National Code Standard 8).", ["attendance"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Course Progress Policy", ["Progress review", "Intervention plan"], "How progress is watched and when the student is warned or reported (National Code Standard 8).", ["course progress", "academic progress"]],
    ["Deferment, Suspension and Cancellation Policy", ["Deferral request", "Suspension request", "Withdrawal request", "CoE cancellation request"], "When a student's study can be put on hold or ended (National Code Standard 9).", ["deferral", "deferment", "suspension", "cancellation policy"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Transfer Between Providers Policy", ["Transfer request", "Release application", "Decision"], "When a student may move to another provider (National Code Standard 7).", ["transfer between", "student transfer", "release"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Student Documents and Records Access Policy", ["Document request", "Enrolment letter", "Transcript request"], "How a student asks for their documents and records.", ["records access", "documents access", "document request"]],
    ["Student Feedback Policy", ["Satisfaction survey", "Course feedback", "Exit survey"], "How student feedback is collected and used.", ["student feedback", "feedback policy"]],
  ]),
  dept("C", "Finance", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Fees, Refunds and Cancellation Policy", ["Refund application", "Visa refusal refund request"], "What students pay and when money is refunded (ESOS Act; National Code Standard 3).", ["refund"]],
    ["Fee Payments and Financial Hardship Policy", ["Payment plan", "Fee extension", "Hardship request"], "Paying fees, payment plans and help for students in hardship.", ["hardship", "fee payment", "payment plan"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Tuition Fee Protection Policy", ["Voluntary advance payment acknowledgement"], "How tuition fees paid in advance are protected.", ["tuition fee protection", "tuition protection"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Student and Provider Default Policy", ["Refund calculation", "Default assessment", "Alternative placement record"], "What happens to fees and placement when a student or the college defaults.", ["provider default", "student default"]],
  ]),
  dept("D", "Academic and LMS", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Training and Assessment Policy", ["Training and assessment strategy", "Delivery plan"], "How training and assessment are planned and delivered.", ["training and assessment"]],
    ["Assessment and Reassessment Policy", ["Assessment submission", "Assessment outcome", "Reassessment request"], "How students are assessed, resubmit and get results (Standards for RTOs 2025).", ["assessment policy", "reassessment"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Academic Integrity and AI Use Policy", ["Original work declaration", "Misconduct investigation"], "Cheating, plagiarism and the use of AI in assessments.", ["integrity", "plagiarism", "cheating"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Recognition of Prior Learning Policy", ["RPL application", "Evidence portfolio", "Assessment decision"], "How earlier skills are recognised (Standards for RTOs 2025).", ["prior learning", "rpl"]],
    ["Credit Transfer Policy", ["Credit transfer application", "Verification and acceptance"], "How units already done elsewhere are credited (Standards for RTOs 2025; AQF).", ["credit transfer"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Assessment Validation Policy", ["Validation plan", "Validation checklist", "Corrective action"], "How assessment tools and judgements are validated.", ["validation"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Industry Engagement Policy", ["Industry consultation", "Employer feedback"], "How industry views shape training and assessment.", ["industry engagement", "industry consultation"]],
    ["Work Placement Policy", ["Placement agreement", "Logbook", "Supervisor assessment"], "Arranging, supervising and assessing work placements.", ["work placement", "placement"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Online and Blended Learning Policy", ["Suitability review", "Engagement monitoring"], "Delivering part of a course online and keeping students engaged.", ["online", "blended"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Training Resources and Facilities Policy", ["Resource checklist", "Equipment inspection"], "The resources, rooms and equipment training needs.", ["resources and facilities", "facilities"]],
    ["Training Product Transition Policy", ["Teach-out plan", "Student transition agreement"], "Moving students when a qualification is replaced or ends.", ["transition", "teach-out"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Certificate and Qualification Issuance Policy", ["Completion checklist", "Certificate reissue", "Statement of attainment request"], "When and how certificates and statements are issued (Standards for RTOs 2025; AQF).", ["certificat", "issuance"]],
  ]),
  dept("E", "Education Agents", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Agent Recruitment and Management Policy", ["Agent application", "Due diligence", "References"], "Choosing, checking and ending agents who recruit for the college (National Code Standard 4).", ["education agent", "agent recruitment", "agent management"]],
    ["Ethical Recruitment Policy", ["Agent code of conduct", "Recruitment declaration"], "Recruiting students honestly and fairly.", ["ethical recruitment"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Agent Monitoring Policy", ["Performance review", "Breach report", "Termination checklist"], "Checking how agents perform and acting on breaches.", ["agent monitoring", "agent performance"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Agent Commission Policy", ["Commission claim", "Eligibility assessment", "Payment approval"], "When and how agents are paid commission.", ["commission"]],
    ["Agent Conflict of Interest Policy", ["Conflict disclosure", "Ownership declaration"], "Agents declaring conflicts of interest and ownership links.", ["agent conflict"]],
  ]),
  dept("F", "Human Resources", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Recruitment and Onboarding Policy", ["Job application", "Staff registration", "Reference verification"], "Hiring staff and getting them started.", ["onboarding", "staff recruitment"]],
    ["Trainer and Assessor Competency Policy", ["Competency matrix", "Qualifications", "Currency evidence"], "The qualifications and current skills trainers and assessors must hold (Standards for RTOs 2025).", ["trainer and assessor", "credential", "competency"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Professional Development Policy", ["PD request", "Activity record", "Development plan"], "How staff keep their skills and knowledge current.", ["professional development"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Trainer Supervision Policy", ["Supervision plan", "Observation report"], "Supervising trainers who are still gaining credentials.", ["supervision"]],
    ["Staff Code of Conduct", ["Policy acknowledgement"], "How staff are expected to behave with students and each other.", ["staff conduct", "staff code"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Performance Management Policy", ["Probation review", "Appraisal", "Improvement plan"], "Probation, appraisals and improvement plans for staff.", ["performance management", "appraisal"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Staff Leave and Attendance Policy", ["Leave application", "Attendance correction", "Timesheet"], "Staff leave, attendance and timesheets.", ["staff leave"]],
    ["Payroll and Employment Records Policy", ["Bank details", "Tax details", "Superannuation details"], "Pay, tax, super and employment records for staff.", ["payroll", "employment records"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Staff Grievances and Discipline Policy", ["Grievance", "Investigation"], "How staff raise grievances and how discipline is handled.", ["grievance", "discipline"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Workplace Respect Policy", ["Confidential incident or harassment report"], "A respectful workplace and how staff report harassment.", ["workplace respect"]],
    ["Staff Offboarding Policy", ["Resignation", "Exit interview", "Clearance"], "Staff leaving the college.", ["offboarding", "exit interview"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Remote Working and IT Use Policy", ["Remote work request", "Acceptable-use acknowledgement"], "Working remotely and using college IT.", ["remote work", "acceptable use", "it use"]],
  ]),
  dept("G", "Compliance and Management", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Governance and Accountability Policy", ["Management declarations", "Responsibility matrix"], "Who governs the college and who is accountable for what.", ["governance"]],
    ["Fit and Proper Person Policy", ["Fit and proper person declarations and assessment"], "Checking the people who run the college are fit and proper.", ["fit and proper"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Risk Management Policy", ["Risk assessment", "Risk register"], "Finding, rating and treating risks.", ["risk management"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Continuous Improvement Policy", ["Improvement request", "Corrective action"], "How feedback and checks lead to improvements (Standards for RTOs 2025).", ["continuous improvement"]],
    ["Internal Audit Policy", ["Audit checklist", "Findings and remediation"], "Checking the college's own compliance and fixing findings.", ["internal audit"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Regulatory Compliance Policy", ["Compliance review", "Notification preparation"], "Meeting regulator obligations and notifying them when needed.", ["regulatory compliance"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["AVETMISS Reporting Policy", ["Data verification", "Exception review"], "Collecting and reporting training data correctly.", ["avetmiss"]],
    ["ESOS and PRISMS Policy", ["CoE reporting", "Change review"], "Reporting overseas student changes in PRISMS.", ["prisms", "esos"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Third-party Arrangements Policy", ["Due diligence", "Agreement", "Monitoring"], "Training or recruiting done by another party on the college's behalf (Standards for RTOs 2025).", ["third party", "third-party"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Conflict of Interest Policy", ["Declaration", "Management plan"], "Declaring and managing conflicts of interest.", ["conflict of interest"]],
    ["Document Control and Versioning Policy", ["Change request", "Review", "Approval"], "How documents are changed, approved and versioned.", ["document control", "versioning"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Privacy and Personal Information Policy", ["Consent", "Access request", "Correction request"], "How personal information is collected, kept and shared (Privacy Act 1988).", ["privacy"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Data Security and Data Breaches Policy", ["Incident report", "Breach assessment"], "Keeping data safe and responding to a data breach.", ["data breach", "data security"]],
    ["Business Continuity Policy", ["Business impact assessment", "Recovery checklist"], "Keeping the college running through a disruption.", ["business continuity"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Marketing and Advertising Policy", ["Advertising approval", "Information review"], "Marketing must be true and not misleading (National Code Standard 1; Standards for RTOs 2025).", ["marketing", "advertising"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Records Retention and Disposal Policy", ["Records review", "Disposal approval"], "What records are kept, for how long and how safely (Standards for RTOs 2025; ESOS Act).", ["records retention", "records management", "disposal"]],
    ["Financial Viability and Insurance Policy", ["Financial risk review", "Insurance review"], "Staying financially viable and properly insured.", ["financial viability", "insurance"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Scope of Registration Policy", ["Course proposal", "Delivery location assessment"], "Adding courses and delivery locations to the college's registration.", ["scope of registration"]],
  ]),
  dept("H", "Health and Safety", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Occupational Health and Safety Policy", ["Hazard report", "Safety inspection"], "Keeping staff and students safe (WHS Act 2011, Victoria: OHS Act 2004).", ["health and safety", "whs", "ohs"]],
    ["Emergency and Evacuation Policy", ["Emergency checklist", "Evacuation drill record"], "What everyone does in an emergency or evacuation.", ["emergency", "evacuation"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Accident and Injury Management Policy", ["Injury report", "Investigation"], "Reporting and investigating accidents and injuries.", ["accident", "injury"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Workshop Safety Policy", ["Induction", "PPE and equipment inspection"], "Working safely in workshops.", ["workshop"]],
    ["Psychosocial Safety Policy", ["Psychosocial risk assessment", "Confidential concerns"], "Managing stress, workload and other psychosocial risks.", ["psychosocial"]],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Contractor and Visitor Safety Policy", ["Visitor registration and induction"], "Keeping contractors and visitors safe on site.", ["contractor", "visitor"]],
  ]),
  dept("I", "Conditional", [
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Under 18 Students Welfare Policy", [], "Care and accommodation for students under 18 (National Code Standard 5).", ["under 18", "under-18", "younger student"], "the college enrols students under 18"],
    ["Child Safety Policy", [], "Keeping children safe.", ["child safe"], "the college works with children"],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Homestay and Accommodation Policy", [], "Arranging and checking homestays and accommodation.", ["homestay", "accommodation"], "the college arranges homestay or accommodation"],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Victorian Skills First Policy", [], "Delivering training funded by Skills First.", ["skills first"], "the college delivers Skills First funded training"],
    ["VET Student Loans Policy", [], "Offering VET Student Loans.", ["vet student loan"], "the college offers VET Student Loans"],
    // rule-policy: technical policy-catalogue 2026-12-29 owner (POLICY-CATALOGUE): catalogue entries; display only.
    ["Apprenticeships and Traineeships Policy", [], "Training apprentices and trainees.", ["apprentice", "trainee"], "the college trains apprentices or trainees"],
  ]),
];

/** Every catalogue entry, conditional ones included. */
export const ALL_NEEDED: Need[] = POLICIES_NEEDED.flatMap((g) => g.list);

/** What the AI is asked when it writes a policy (at most 1,000 characters go to it). */
export function policyAsk(name: string, uses: string[] = []): string {
  const need = POLICIES_NEEDED.flatMap((g) => g.list).find((n) => n.name.toLowerCase() === name.trim().toLowerCase());
  return [
    `Write the complete, ready-to-approve "${name.trim()}" of an Australian RTO that also enrols overseas students (CRICOS).`,
    need ? `It covers: ${need.why}` : "",
    need?.forms.length ? `Name these forms where the procedure uses them: ${need.forms.join(", ")}.` : "",
    "It must meet the Standards for RTOs 2025 (ASQA), the ESOS Act 2000, the National Code 2018 and any other Australian law that applies; name the exact standard or section each rule meets.",
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    "Sections: 1 Purpose; 2 Scope; 3 Definitions; 4 Policy (numbered statements); 5 Procedure (steps with timeframes in days); 6 Responsibilities; 7 Legislation and standards; 8 Related policies and forms; 9 Records kept; 10 Review (yearly) and version control: a table of Version and Date only (no author or approver), the version only as {{document.version}}.",
    uses.length ? `It relies on these policies of the college: refer to them by name, do not repeat them: ${uses.join(", ")}.` : "",
    "Details that change per document are variables in double braces, e.g. {{organisation_name}}.",
  ].filter(Boolean).join(" ").slice(0, 1000);
}
