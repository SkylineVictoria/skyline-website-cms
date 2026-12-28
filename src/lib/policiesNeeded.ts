// POLICIES-NEEDED (owner 2026-12-28): the policies an RTO with overseas students is expected to have, and what the AI is asked
// to write for each (Standards for RTOs 2025, ESOS Act 2000, National Code 2018 and the other law named).
// rule-policy: technical policies-needed 2026-12-28 owner (POLICIES-NEEDED): the list of policies the college needs; display only.
export type Need = { name: string; why: string; match: string[] };
export const POLICIES_NEEDED: Array<{ group: string; list: Need[] }> = [
  { group: "Students", list: [
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Admissions and Enrolment Policy", why: "Who can enrol and how (National Code Standards 2 and 3; Standards for RTOs 2025).", match: ["admission", "enrolment policy"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Fees and Refund Policy", why: "What students pay and when money is refunded (ESOS Act; National Code Standard 3).", match: ["refund"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Complaints and Appeals Policy", why: "How a student complains or appeals and gets an answer (National Code Standard 10; Standards for RTOs 2025).", match: ["complaint", "appeal"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Course Progress Policy", why: "How progress is watched and when the student is warned or reported (National Code Standard 8).", match: ["course progress", "academic progress"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Attendance Policy", why: "Attendance expected and what happens when it drops (National Code Standard 8).", match: ["attendance"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Deferral, Suspension and Cancellation Policy", why: "When a student's study can be put on hold or ended (National Code Standard 9).", match: ["deferral", "suspension", "cancellation"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Student Transfer Policy", why: "When a student may move to another provider (National Code Standard 7).", match: ["transfer between", "student transfer", "release"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Student Support and Wellbeing Policy", why: "The help students get with study and life in Australia (National Code Standard 6; Standards for RTOs 2025).", match: ["support", "wellbeing"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Under 18 Students Welfare Policy", why: "Care and accommodation for students under 18 (National Code Standard 5).", match: ["under 18", "under-18", "younger student"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Critical Incident Policy", why: "What staff do when something serious happens to a student (National Code Standard 6).", match: ["critical incident"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Recognition of Prior Learning Policy", why: "How earlier skills are recognised (Standards for RTOs 2025).", match: ["prior learning", "rpl"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Credit Transfer Policy", why: "How units already done elsewhere are credited (Standards for RTOs 2025; AQF).", match: ["credit transfer"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Assessment Policy", why: "How students are assessed, resubmit and get results (Standards for RTOs 2025).", match: ["assessment policy"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Academic Integrity Policy", why: "Cheating, plagiarism and the use of AI in assessments.", match: ["integrity", "plagiarism", "cheating"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Language, Literacy, Numeracy and Digital Policy", why: "Checking a student can cope with the course before they start (Standards for RTOs 2025).", match: ["llnd", "literacy", "numeracy"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Certificate Issuance Policy", why: "When and how certificates and statements are issued (Standards for RTOs 2025; AQF).", match: ["certificat", "issuance"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Unique Student Identifier Policy", why: "Collecting and checking every student's USI (Student Identifiers Act 2014).", match: ["usi", "unique student identifier"] },
    { name: "Student Code of Conduct", why: "How students are expected to behave and what happens if they do not.", match: ["code of conduct", "student conduct"] },
  ] },
  { group: "Agents and marketing", list: [
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Education Agents Policy", why: "Choosing, checking and ending agents who recruit for the college (National Code Standard 4).", match: ["agent"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Marketing and Advertising Policy", why: "Marketing must be true and not misleading (National Code Standard 1; Standards for RTOs 2025).", match: ["marketing", "advertising"] },
  ] },
  { group: "Staff", list: [
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Trainer and Assessor Credentials Policy", why: "The qualifications and current skills trainers and assessors must hold (Standards for RTOs 2025).", match: ["trainer", "credential"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Work Health and Safety Policy", why: "Keeping staff and students safe (WHS Act 2011, Victoria: OHS Act 2004).", match: ["health and safety", "whs", "ohs"] },
    { name: "Staff Code of Conduct", why: "How staff are expected to behave with students and each other.", match: ["staff conduct", "staff code"] },
  ] },
  { group: "The college", list: [
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Privacy Policy", why: "How personal information is collected, kept and shared (Privacy Act 1988).", match: ["privacy"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Access and Equity Policy", why: "Fair access and reasonable adjustments for every student (Disability Discrimination Act 1992).", match: ["access and equity", "equity"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Records Management Policy", why: "What records are kept, for how long and how safely (Standards for RTOs 2025; ESOS Act).", match: ["record"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Continuous Improvement Policy", why: "How feedback and checks lead to improvements (Standards for RTOs 2025).", match: ["continuous improvement", "improvement"] },
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    { name: "Third Party Arrangements Policy", why: "Training or recruiting done by another party on the college's behalf (Standards for RTOs 2025).", match: ["third party", "third-party"] },
  ] },
];


/** What the AI is asked when it writes a policy (at most 1,000 characters go to it). */
export function policyAsk(name: string, uses: string[] = []): string {
  const need = POLICIES_NEEDED.flatMap((g) => g.list).find((n) => n.name.toLowerCase() === name.trim().toLowerCase());
  return [
    `Write the complete, ready-to-approve "${name.trim()}" of an Australian RTO that also enrols overseas students (CRICOS).`,
    need ? `It covers: ${need.why}` : "",
    "It must meet the Standards for RTOs 2025 (ASQA), the ESOS Act 2000, the National Code 2018 and any other Australian law that applies; name the exact standard or section each rule meets.",
    // rule-policy: technical policy-steps 2026-12-28 owner (POLICY-STEPS): the policy writer's AI, chat and upload controls; display only.
    "Sections: 1 Purpose; 2 Scope; 3 Definitions; 4 Policy (numbered statements); 5 Procedure (steps with timeframes in days); 6 Responsibilities; 7 Legislation and standards; 8 Related policies and forms; 9 Records kept; 10 Review (yearly) and version control; write the version only as {{document.version}}.",
    uses.length ? `It relies on these policies of the college: refer to them by name, do not repeat them: ${uses.join(", ")}.` : "",
    "Details that change per document are variables in double braces, e.g. {{organisation_name}}.",
  ].filter(Boolean).join(" ").slice(0, 1000);
}
