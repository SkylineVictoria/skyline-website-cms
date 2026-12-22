/**
 * QI-SURVEYS (owner 2026-12-22, "let system generate functionality in such a way its filled easily"): the learner engagement and
 * employer satisfaction questions (ASQA Quality Indicators, rated 1 strongly disagree to 4 strongly agree) and the summary the QI
 * webform asks for, worked out from the answers: surveys sent and returned, satisfaction per question, strengths and areas to improve.
 */
export type SurveyKind = "learner" | "employer";
// rule-policy: regulatory qi-surveys 2026-12-22 owner (QI-SURVEYS): the Quality Indicator survey topics (https://www.asqa.gov.au/rtos/quality-indicators); no configurable value.
export const QUESTIONS: Record<SurveyKind, { key: string; text: string; topic: string }[]> = {
  learner: [
    { key: "q1", text: "The training focused on relevant skills.", topic: "relevance of the skills taught" },
    { key: "q2", text: "Trainers had an excellent knowledge of the subject.", topic: "trainers' knowledge" },
    { key: "q3", text: "Trainers explained things clearly.", topic: "clear explanations" },
    { key: "q4", text: "Trainers encouraged me to ask questions.", topic: "encouragement to ask questions" },
    { key: "q5", text: "Training resources and equipment were in good condition.", topic: "resources and equipment" },
    { key: "q6", text: "Assessments were based on realistic activities.", topic: "realistic assessments" },
    { key: "q7", text: "It was always easy to know the standards expected.", topic: "clear standards" },
    { key: "q8", text: "I received useful feedback on my assessments.", topic: "assessment feedback" },
    { key: "q9", text: "The RTO had a good range of services to support learners.", topic: "learner support services" },
    { key: "q10", text: "Overall, I am satisfied with the training.", topic: "overall satisfaction" },
    { key: "q11", text: "I would recommend this RTO to others.", topic: "recommending the RTO" },
  ],
  employer: [
    { key: "q1", text: "The training reflected current industry practice.", topic: "current industry practice" },
    { key: "q2", text: "The training prepared learners well for the workplace.", topic: "workplace readiness" },
    { key: "q3", text: "Trainers had excellent knowledge and experience.", topic: "trainers' knowledge and experience" },
    { key: "q4", text: "The RTO communicated well with us.", topic: "communication with employers" },
    { key: "q5", text: "Assessments were appropriate to the job.", topic: "job-relevant assessment" },
    { key: "q6", text: "Overall, we are satisfied with the training.", topic: "overall satisfaction" },
    { key: "q7", text: "We would recommend this RTO to other employers.", topic: "recommending the RTO" },
  ],
};
export const SCALE = ["Strongly disagree", "Disagree", "Agree", "Strongly agree"];

export interface SurveyInvite { kind: SurveyKind; answered_at: string | null; answers: Record<string, number | string> | null }
export interface SurveySummary { sent: number; returned: number; perQuestion: { key: string; text: string; agree: number; n: number }[]; findings: string; actions: string }

const pct = (n: number, d: number) => (d ? Math.round((n / d) * 100) : 0);

/** Counts, % agreeing (3 or 4) per question, and the findings / improvement text from the answers of one survey kind. */
export function summarise(kind: SurveyKind, invites: SurveyInvite[]): SurveySummary {
  const mine = invites.filter((i) => i.kind === kind);
  const answered = mine.filter((i) => i.answered_at && i.answers);
  const perQuestion = QUESTIONS[kind].map((q) => {
    const vals = answered.map((i) => Number(i.answers?.[q.key])).filter((v) => v >= 1 && v <= 4);
    return { key: q.key, text: q.text, agree: pct(vals.filter((v) => v >= 3).length, vals.length), n: vals.length };
  });
  const rated = perQuestion.filter((q) => q.n > 0);
  const topic = (k: string) => QUESTIONS[kind].find((q) => q.key === k)?.topic ?? k;
  let findings = "", actions = "";
  if (rated.length) {
    const sorted = [...rated].sort((a, b) => b.agree - a.agree);
    const overall = Math.round(rated.reduce((t, q) => t + q.agree, 0) / rated.length);
    const best = sorted.slice(0, 2), low = sorted.slice(-2).reverse().filter((q) => !best.includes(q));
    const who = kind === "learner" ? "learners" : "employers";
    // rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): display / design data; no configurable value.
    findings = `${answered.length} of ${mine.length} ${who} answered (${pct(answered.length, mine.length)}%). On average ${overall}% agreed with the statements. Strongest: ${best.map((q) => `${topic(q.key)} (${q.agree}%)`).join(", ")}.`
      + (low.length ? ` Lowest: ${low.map((q) => `${topic(q.key)} (${q.agree}%)`).join(", ")}.` : "");
    // rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): an area below 80% agreement is an area to improve; no configurable value.
    const weak = rated.filter((q) => q.agree < 80).sort((a, b) => a.agree - b.agree);
    actions = weak.length
      // rule-policy: technical qi-surveys 2026-12-22 owner (QI-SURVEYS): display / design data; no configurable value.
      ? `Actions for ${weak.slice(0, 3).map((q) => topic(q.key)).join(", ")}: reviewed with trainers and management, improvements scheduled and checked in next year's survey.`
      : `Every area had 80% or more agreement; current practice is kept and monitored through next year's survey.`;
  }
  return { sent: mine.length, returned: answered.length, perQuestion, findings, actions };
}
