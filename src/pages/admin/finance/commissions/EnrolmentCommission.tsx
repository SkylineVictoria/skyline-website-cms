// ACM (client 2026-12-10, Q10): the commission side of one Qualification on the student's record (staff): agency / consultant attribution
// history, previous Australian study facts (Standard 4), the documented decisions, the Standard 7 transfer decision (a separate record),
// eligibility and the commission transactions. Facts are recorded with evidence; a fact alone never clears a hold while the rule is unverified.
// rule-policy: technical acm-ui 2026-12-10 client (ACM-009, Q10): display and forms; every rule is checked by the acm_* functions.
import { brandText } from "@/lib/brandText";
import { COMPONENT, ELIGIBILITY, REG_OUTCOME, acmDo, aud, say } from "@/lib/acm";
import { ActionForm, Box, Details, ErrorBox, Grid, Note, Pill, day, str, useAcm } from "./kit";
import { RegulatoryDecide } from "./ComplianceViews";
import CommissionHoldNotice from "@/components/finance/staff/CommissionHoldNotice";
import { RolesContext, needs, type StaffRole } from "./roles";

type Row = Record<string, any>;  
const YESNO: [string, string][] = [["unknown", "Not known"], ["yes", "Yes"], ["no", "No"]];
const STD7 = { approved: { label: "Release approved", tone: "success" }, refused: { label: "Release refused", tone: "secondary" }, not_required: { label: "Not required", tone: "muted" } } as const;

export default function EnrolmentCommission({ enrolmentId }: { enrolmentId: string }) {
  const meta = useAcm<{ roles: StaffRole[]; rules: Row[] }>("acm_admin_queues");
  const q = useAcm<Row>("acm_enrolment_commission", { p_enrolment: enrolmentId });
  const roles = meta.data?.roles ?? null;
  const d = q.data;
  if (!d) return <div className="py-2"><ErrorBox text={q.error || meta.error} />{q.error ? null : <p className="text-sm">Loading…</p>}</div>;
  const reg = d.regulatory ?? {}; const prior = (d.priorStudy ?? []).find((p: Row) => !p.superseded_at) ?? (d.priorStudy ?? [])[0];
  const who = needs(roles, "admin", "rto_manager", "ceo");
  return <RolesContext.Provider value={roles}><div className="space-y-4" data-testid="enrolment-commission">
    <CommissionHoldNotice enrolmentId={enrolmentId} />
    <Box title="Agency and consultant">
      <Grid rows={d.attribution ?? []} empty="Direct student (no agency)." rowKey={(_, i) => String(i)} cols={[{ label: "Agency", render: (a) => a.agency }, { label: "Consultant", render: (a) => a.consultant ?? "" },
        { label: "From", render: (a) => day(a.from) }, { label: "To", render: (a) => (a.to ? day(a.to) : "Current") }, { label: "How", render: (a) => say(a.source) }]} />
    </Box>

    <Box title="Standard 4: previous study with an Australian provider" testId="enrolment-std4" actions={<ActionForm label="Record previous-study facts" testId="acm-prior-study" disabledWhy={who}
      intro="Record what the evidence shows (PRISMS history, letters). These facts inform the commission restriction; they do not decide it while the rule is unverified."
      fields={[{ key: "previousAuStudy", label: "Studied with an Australian registered provider before", type: "select", options: YESNO, initial: prior?.previous_au_study ?? "unknown" },
        { key: "studyEvidence", label: "Evidence", required: true }, { key: "previousProvider", label: "Previous provider" }, { key: "previousCourse", label: "Previous (principal) course" },
        { key: "principalCommencedOn", label: "Principal course commenced", type: "date" }, { key: "principalCompleted", label: "Principal course completed", type: "select", options: YESNO, initial: prior?.principal_completed ?? "unknown" },
        { key: "principalCompletedOn", label: "Completed on", type: "date" }, { key: "originalCoes", label: "Original CoE number(s)" }, { key: "slitAcceptedOn", label: brandText("SLIT accepted the student on"), type: "date" },
        { key: "exceptionClaimed", label: "Exception claimed (e.g. provider closure)" }, { key: "exceptionEvidence", label: "Exception evidence" }]}
      onRun={(v) => acmDo("acm_prior_study_save", { p_enrolment: enrolmentId, p_data: Object.fromEntries(Object.entries(v).map(([k, x]) => [k, typeof x === "string" ? x.trim() || null : x])) })} />}>
      <Details items={[["Commission restriction", reg.result === "prohibited" ? "Prohibited (NC01)" : reg.result === "pending" ? "On hold (not established, or the rule is unverified)" : "Clear"],
        ["Previous Australian study", prior ? YESNO.find(([k]) => k === prior.previous_au_study)?.[1] : "Not recorded"], ["Provider / course", prior ? [prior.previous_provider, prior.previous_course].filter(Boolean).join(" · ") : ""],
        ["Principal course completed", prior ? `${YESNO.find(([k]) => k === prior.principal_completed)?.[1] ?? ""}${prior.principal_completed_on ? ` (${day(prior.principal_completed_on)})` : ""}` : ""],
        ["Exception claimed", prior?.exception_claimed ?? ""], ["Recorded", prior ? `${prior.recorded_by_name ?? prior.source} ${day(prior.recorded_at)}` : ""]]} />
      <Grid rows={reg.assessments ?? []} rowKey={(a) => String(a.ruleId)} empty="No rule applies." cols={[{ label: "Rule", render: (a) => `${a.ruleCode} v${a.ruleVersion}${a.verified ? "" : " (unverified)"}` },
        { label: "Outcome", render: (a) => <Pill map={REG_OUTCOME} value={a.outcome} /> }, { label: "Basis", render: (a) => (a.documentedId ? "Documented decision" : "Rule engine") }, { label: "Why", render: (a) => a.reason ?? "" }]} />
      <RegulatoryDecide enrolmentId={enrolmentId} rules={meta.data?.rules} disabledWhy={needs(roles, "rto_manager", "ceo")} />
      {(d.documented ?? []).length ? <Grid rows={d.documented} cols={[{ label: "Decided", render: (x) => `${x.decided_by_name ?? ""} (${x.decided_role ?? ""}) ${day(x.decided_at)}` },
        { label: "Outcome", render: (x) => <Pill map={REG_OUTCOME} value={x.outcome} /> }, { label: "Reason", render: (x) => x.reason }, { label: "Evidence", render: (x) => x.evidence ?? "" },
        { label: "Current", render: (x) => (x.superseded_at ? "Replaced" : "Yes") }]} /> : null}
    </Box>

    <Box title="Standard 7: transfer between providers (separate record)" testId="enrolment-std7" actions={<ActionForm label="Record the transfer decision" disabledWhy={who} fields={[
      { key: "decision", label: "Decision", type: "select", options: [["approved", "Release approved"], ["refused", "Release refused"], ["not_required", "Not required"]] },
      { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "evidence", label: "Evidence" }]}
      onRun={(v) => acmDo("acm_std7_decide", { p_enrolment: enrolmentId, p_decision: v.decision, p_reason: str(v.reason), p_evidence: str(v.evidence) })} />}>
      <Note>An approved transfer does not decide commission: Standard 4 is assessed on its own.</Note>
      <Grid rows={d.std7} empty="No transfer decision." cols={[{ label: "Decision", render: (x) => <Pill map={STD7} value={x.decision} /> }, { label: "Reason", render: (x) => x.reason },
        { label: "By", render: (x) => `${x.decided_by_name ?? ""} ${day(x.decided_at)}` }, { label: "Current", render: (x) => (x.superseded_at ? "Replaced" : "Yes") }]} />
    </Box>

    <Box title="Commission">
      {/* COMMISSION-IN-PLANS (owner 2026-12-11): eligibility is the payment plan's switch; the Standard 4 hold is separate and still applies */}
      <p className="text-sm" data-testid="acm-plan-switch">Payment plan: <b>{d.eligibility?.scope === "none" ? "no payment plan yet (commission is held until one is assigned)" : d.eligibility?.enabled ? "Commission eligible" : "Not commission eligible"}</b>
        {d.eligibility?.scope === "none" ? "" : " (the plan's switch; each instalment can differ: see the student's Fees & payments, where the CEO changes it or approves the RTO Manager's request)"}. The Standard 4 regulatory hold applies even when it is on.</p>
      <Grid rows={d.transactions} rowKey={(t) => t.transactionId} empty="No commission transactions yet (only reconciled payments create them)." cols={[{ label: "Paid", render: (t) => day(t.paidAt) },
        { label: "Fee", render: (t) => `${COMPONENT[t.feeCategory] ?? say(t.feeCategory)}${t.instalmentSeq ? ` · instalment ${t.instalmentSeq}` : ""}` }, { label: "Received", render: (t) => aud(t.gross), className: "text-right" },
        { label: "Eligibility", render: (t) => <><Pill map={ELIGIBILITY} value={t.eligibility} />{t.reasonCode ? <span className="block text-xs text-foreground-500">{t.reasonCode}</span> : null}{t.hold ? <span className="block text-xs text-amber-700">{t.hold}</span> : null}</> },
        { label: "Commission", render: (t) => aud(t.total), className: "text-right" }, { label: "Batching", render: (t) => say(t.processing) }]} />
    </Box>
  </div></RolesContext.Provider>;
}
