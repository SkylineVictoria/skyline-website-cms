// RULES-OVERVIEW (owner 2026-12-16: "show something which is editable and read only differently so admin dont get confused"; "make it look like
// slit"): the fixed rules shown on Settings & Policies › All rules, in plain words, for information only. Each one is enforced by the database
// or the workflow named in CLAUDE.md / docs; this list only describes them and changes nothing.
// RULES-REGISTER (owner 2026-12-16, CLAUDE.md "Rules register"): every change that adds, changes or drops a fixed rule updates this list in
// the same commit, in plain words for a SLIT admin.
// rule-policy: technical rules-overview 2026-12-16 owner (RULES-OVERVIEW): plain-word descriptions of fixed rules for display; no value is read or enforced here.

/** topic: the All rules tile (admissions, classes, assessments, finance, agents, staff, messages, website, system). name: the rule as one plain
 *  sentence for a SLIT admin. why: one plain sentence on what it means or what to do. source: "law" or "system" (a SLIT decision built in).
 *  ref: the task tag in docs/HISTORY.md (where the rule was decided); since: the date it applies from. Every new fixed rule fills all six. */
export type FixedRule = { topic: string; name: string; why: string; source: "law" | "system"; ref?: string; since?: string };

export const FIXED_RULES: FixedRule[] = [
  { topic: "admissions", name: "Once a student signs the application, nobody can edit it", why: "Mistakes are fixed by sending it back with Action required; the student signs again.", source: "law", ref: "SIGNED-APPLICATION", since: "2026-11-27" },
  { topic: "admissions", name: "Only SLIT admins edit a submitted application", why: "Every change is recorded with who made it and when.", source: "system", ref: "SIGNED-APPLICATION", since: "2026-11-27" },
  { topic: "admissions", name: "AVETMISS answers are saved only as official codes", why: "Checked on every save so NCVER reporting has no gaps.", source: "law", ref: "AVETMISS-NO-JUNK", since: "2026-11-26" },
  { topic: "admissions", name: "Each student's USI is checked with the USI Registry", why: "The search runs only when the student allows it.", source: "law", ref: "USI-CONSENT-DEFAULT", since: "2026-12-08" },
  { topic: "admissions", name: "Only an Admin can change the dates on a student's induction", why: "A reason is required; each change is logged and a new copy of the induction form is kept. The date cannot be in the future or before the CoE / VoE, and insurance expiry must be after its start.", source: "system", ref: "INDUCTION-DATES", since: "2026-12-16" },
  { topic: "finance", name: "The student pays the initial fees right after signing the offer, on the same page", why: "Signing never waits for payment. The amount is set by the system; the student cannot change it. If nothing is paid, one \"payment pending\" email is sent.", source: "system", ref: "OFFER-SIGN-PAY", since: "2026-12-16" },
  { topic: "finance", name: "Only an Admin can split the initial payment, and only before the first payment", why: "Give a reason; it is logged and no email is sent. The student's link then asks for the first part, then the rest.", source: "system", ref: "OFFER-SIGN-PAY", since: "2026-12-16" },
  { topic: "admissions", name: "A student becomes Active only after finishing induction", why: "Induction is done in person in a session run by staff.", source: "system", ref: "INDUCTION-ONLY-PATH", since: "2026-12-15" },
  { topic: "classes", name: "A CoE student is never booked over the weekly hour limit", why: "Catch-up classes count too. The number of hours is the setting CoE weekly study hours.", source: "law", ref: "COE-WEEK-CAP", since: "2026-12-15" },
  { topic: "classes", name: "A student's start date comes from their enrolment", why: "Add to batch shows it locked. To change it, change it on the student's application.", source: "system", ref: "ENROLMENT-START-LOCKED", since: "2026-12-16" },
  { topic: "classes", name: "Every Regular batch follows the master calendar", why: "Its units and dates come from the master. You pick only the class times, trainer and room.", source: "system", ref: "PREREQ-MASTER-RUNS", since: "2026-12-16" },
  { topic: "classes", name: "A new Regular batch starts at the next unit start on the master calendar", why: "No start date is picked for a batch; each student starts on the date on their enrolment.", source: "system", ref: "FIRST-BATCH-NEXT-START", since: "2026-12-16" },
  { topic: "classes", name: "A new PreReq batch gets its later runs in the background", why: "The student's own PreReq run is saved at once; the runs before the other master unit starts appear within 5 minutes.", source: "system", ref: "PREREQ-RUNS-LATER", since: "2026-12-16" },
  { topic: "classes", name: "Every Regular batch follows one PreReq batch of its course and CoE / VoE side", why: "When you make a Regular batch you pick one of the side's PreReq batches or make a new one with it. A PreReq batch always has a Regular batch following it; when a run is full it opens another run for the same weeks.", source: "system", ref: "REGULAR-PICKS-PREREQ", since: "2026-12-16" },
  { topic: "classes", name: "The class-time grid shows only free trainers and rooms", why: "A busy time is left blank; a trainer or room free at none of the times is not listed.", source: "system", ref: "ONLY-FREE", since: "2026-12-16" },
  { topic: "classes", name: "New batches start switched off", why: "Switch a batch on from its card when it should take students.", source: "system", ref: "CREATE-BATCH-TYPES", since: "2026-12-15" },
  { topic: "classes", name: "A batch with no students keeps no room or trainer", why: "They are given back, and picked again when a student joins.", source: "system", ref: "STUDENT-HOLDS-RESOURCES", since: "2026-12-11" },
  { topic: "classes", name: "A batch with students in it cannot be switched off", why: "Move the students to another batch first.", source: "system", ref: "BATCH-NO-DEACTIVATE-WITH-STUDENTS", since: "2026-12-07" },
  { topic: "classes", name: "A trainer teaches only the courses they are linked to", why: "Link the trainer to the course first.", source: "system", ref: "COURSE-TRAINERS-ONLY", since: "2026-12-09" },
  { topic: "classes", name: "A room or trainer picked for the new Regular batch is taken for the new PreReq batch", why: "Pick another room, trainer or time for the PreReq batch on its page in Add to batch.", source: "system", ref: "PREREQ-HOLDS-REGULAR-PICKS", since: "2026-12-16" },
  { topic: "classes", name: "A room or trainer cannot be in two classes at the same time", why: "The booking is refused and the clashing class is named.", source: "system" },
  { topic: "classes", name: "Units start on a Monday and end on a Sunday", why: "Whole weeks only.", source: "system", ref: "UNIT-WEEK-ALIGN", since: "2026-12-11" },
  { topic: "classes", name: "Changing a master calendar date moves every future class for every student", why: "Past classes and results stay as they were.", source: "system", ref: "MASTER-CHANGE", since: "2026-12-16" },
  { topic: "assessments", name: "Only staff with an active HR staff profile can mark", why: "Ask HR to add a staff profile if marking is blocked.", source: "system", ref: "ASSESSMENT-RULES", since: "2026-12-02" },
  { topic: "assessments", name: "The student signs once, when they submit", why: "That one signature covers every declaration in the workbook.", source: "law", ref: "ASSESSMENT-RULES", since: "2026-12-02" },
  { topic: "assessments", name: "Only an Admin or RTO Manager can void or reset an attempt", why: "A reason is required and kept. Voided attempts do not count.", source: "system", ref: "ASSESSMENT-RULES", since: "2026-12-02" },
  { topic: "assessments", name: "Office use is done in person", why: "Staff confirm the student was shown their result and told about appeal rights.", source: "law", ref: "ASSESSMENT-RULES", since: "2026-12-02" },
  { topic: "assessments", name: "A result is final only after office use", why: "Competent, and Not Yet Competent on the last attempt, are reported to NCVER after office use.", source: "law", ref: "AVETMISS-OUTCOME", since: "2026-12-01" },
  { topic: "assessments", name: "Official copies are never overwritten", why: "A correction makes a new copy; old copies are kept.", source: "law", ref: "ASSESSMENT-RULES", since: "2026-12-02" },
  { topic: "finance", name: "Commission is paid on tuition only", why: "Never on enrolment or material fees.", source: "system", ref: "ACM-CEO-ANSWERS", since: "2026-12-10" },
  { topic: "finance", name: "Before induction is finished, a refund is everything paid less the enrolment fee", why: "The enrolment fee kept is the setting Refunds: non-refundable enrolment fee. The student can ask from their portal, or staff record it.", source: "system", ref: "REFUND-RULES-2", since: "2026-12-16" },
  { topic: "finance", name: "After induction is finished, there is no refund", why: "Only the CEO can approve an exception. Staff raise it with a reason; then the RTO Manager enters the amount with a reason and the CEO approves the refund.", source: "system", ref: "REFUND-RULES-2", since: "2026-12-16" },
  { topic: "finance", name: "Scholarships need the RTO Manager, then the CEO", why: "Each change to a live payment plan is approved and recorded.", source: "system", ref: "SCHOLARSHIPS", since: "2026-12-10" },
  { topic: "system", name: "aXcelerate is read only", why: "Skyline reads from aXcelerate and never writes to it.", source: "system", ref: "AXCELERATE-READ-ONLY", since: "2026-11-28" },
  { topic: "system", name: "Real student, application and assessment records are never deleted", why: "History and documents are always kept.", source: "law", ref: "HARD-RULES", since: "2026-11-27" },
  { topic: "system", name: "Sign-in, roles and permissions are checked by the system", why: "Who can see and change what cannot be switched off here.", source: "system" },
];
