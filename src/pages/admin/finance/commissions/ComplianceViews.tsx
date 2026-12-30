// ACM-FR-11, ACM-009 (client 2026-12-10, CEO 10 Dec, client Q10): the regulatory rule library and Standard 4 / 7 records, reassignments (within the agency: SLIT admin;
// to another agency: RTO Manager then CEO in Approvals), and the compliance registers (submissions, sharing, service targets, retention,
// benefits). Rules stay "unverified" until the RTO Manager / CEO verifies them; nothing here invents law. Commission eligibility is the payment
// plan's switch since COMMISSION-IN-PLANS (owner 2026-12-11): the library plan, then each instalment on the student's Fees & payments.
// rule-policy: technical acm-ui 2026-12-10 client (ACM): display and forms; every rule is checked by the acm_* functions.
import { brandText } from "@/lib/brandText";
import { Link } from "react-router-dom";
import { REG_OUTCOME, acmDo, aud, say } from "@/lib/acm";
import { ActionForm, Box, ErrorBox, Grid, Note, Pill, day, melbourneToday, num, str, useAcm, type FieldSpec } from "./kit";
import { needs, useRoles } from "./roles";

type Row = Record<string, any>;  
const RULE = { unverified: { label: "Unverified", tone: "warn" }, verified: { label: "Verified", tone: "success" }, retired: { label: "Retired", tone: "muted" } } as const;
const GENERIC = { pending: { label: "Pending", tone: "warn" }, approved: { label: "Approved", tone: "success" }, rejected: { label: "Rejected", tone: "secondary" }, returned: { label: "Returned", tone: "accent" },
  cancelled: { label: "Cancelled", tone: "muted" }, draft: { label: "Draft", tone: "muted" }, submitted: { label: "Submitted", tone: "accent" }, accepted: { label: "Accepted", tone: "success" },
  running: { label: "Running", tone: "accent" }, paused: { label: "Paused", tone: "warn" }, met: { label: "Met", tone: "success" }, breached: { label: "Missed", tone: "secondary" },
  verified: { label: "Verified", tone: "success" }, unverified: { label: "Unverified (no disposal)", tone: "warn" }, open: { label: "Open", tone: "warn" }, closed: { label: "Closed", tone: "success" } } as const;

/**
 * COMMISSION-BAN-TEXT (owner 2026-12-23: "Can u create these 2 things"): the Verify form of the onshore-transfer commission rule comes
 * filled in from the authorised text of the law (National Code amendment F2026L00033, Standards 4.7 / 4.8), so the RTO Manager / CEO
 * reads it against the source and presses Verify; their name and the time are recorded by the system. Every field stays editable.
 */
// rule-policy: regulatory commission-ban-text 2026-12-23 owner (COMMISSION-BAN-TEXT): wording of National Code Standards 4.7 / 4.8; source https://www.legislation.gov.au/F2026L00033/asmade/text; no configurable value.
const STD4_TEXT = {
  legalReference: "National Code of Practice for Providers of Education and Training to Overseas Students 2018, Standards 4.7 and 4.8, inserted by the National Code Amendment (Education Agent Commissions) Instrument 2026 (F2026L00033, registered 20/01/2026, in force 21/01/2026)",
  // rule-policy: regulatory commission-ban-text 2026-12-23 owner (COMMISSION-BAN-TEXT): wording of the law; source https://www.legislation.gov.au/F2026L00033/asmade/text; no configurable value.
  clause: "Standard 4.7 (prohibition); Standard 4.8.1, 4.8.2, 4.8.3 (permitted commission)",
  criteria: brandText("Standard 4.7: unless Standard 4.8 applies, SLIT must not give an education agent commission (money or any other benefit) for recruiting an overseas student who has commenced studying in a course with another registered provider."),
  // rule-policy: regulatory commission-ban-text 2026-12-23 owner (COMMISSION-BAN-TEXT): wording of the law; source https://www.legislation.gov.au/F2026L00033/asmade/text; no configurable value.
  exceptionCriteria: brandText("Standard 4.8: commission may be given for an overseas student (4.8.1) who became an accepted student of SLIT on or before 31 March 2026; (4.8.2) for the courses delivered by SLIT as specified in the CoEs for which the student visa was granted (packaged courses); or (4.8.3) for a course that commences after the student completed their principal course with the other provider. 4.8.2 is recorded as a documented exception with the CoEs as evidence."),
  evidence: "Read the authorised version of F2026L00033 (Schedule 1, item 1: Standards 4.7 and 4.8) at https://www.legislation.gov.au/F2026L00033/asmade/text and checked that the criteria and exceptions above match it.",
};
function verifyFields(code: string): FieldSpec[] {
  const t = code === "NC-STD4-ONSHORE-TRANSFER" ? STD4_TEXT : null;
  // rule-policy: regulatory commission-ban-text 2026-12-23 owner (COMMISSION-BAN-TEXT): legal reference and clause of the law checked; source https://www.legislation.gov.au/F2026L00033/asmade/text; no configurable value.
  return [{ key: "legalReference", label: "Legal reference", required: true, initial: t?.legalReference }, { key: "clause", label: "Clause", required: true, initial: t?.clause },
    { key: "effectiveFrom", label: "Effective from (acceptances from this date)", type: "date", required: true, initial: "2026-04-01" }, { key: "effectiveTo", label: "Effective to", type: "date" },
    { key: "criteria", label: "Rule (plain words)", type: "textarea", initial: t?.criteria }, { key: "exceptionCriteria", label: "Exceptions", type: "textarea", initial: t?.exceptionCriteria },
    // rule-policy: regulatory commission-ban-text 2026-12-23 owner (COMMISSION-BAN-TEXT): verification needs the document checked; source https://www.legislation.gov.au/F2026L00033/asmade/text; no configurable value.
    { key: "evidence", label: "Evidence (document checked)", type: "textarea", required: true, initial: t?.evidence }];
}

export function RegulatoryView() {
  const roles = useRoles();
  const q = useAcm<Row>("acm_admin_queues");
  const who = needs(roles, "rto_manager", "ceo");
  return <div className="space-y-4">
    <Note tone="warn">Standard 4 commission restriction (from 1 April 2026, client Q10): based on previous study with an Australian registered provider. While the rule is unverified, overseas students' commission stays on compliance hold unless the RTO Manager or CEO documents “restriction not engaged” with evidence.
      Once verified: prohibited → NC01 (NCB); cannot be established → hold. Nobody overrides a confirmed prohibition. Standard 7 (transfer release) is a separate record.</Note>
    <ErrorBox text={q.error} />
    <Box title="Rule library" testId="acm-rules" actions={<ActionForm label="Add a rule (unverified)" disabledWhy={who} fields={[{ key: "code", label: "Rule code", required: true }, { key: "title", label: "Title", required: true },
      { key: "criteria", label: "Criteria (plain words)", type: "textarea", required: true }]} onRun={(v) => acmDo("acm_regulatory_rule_add", { p_code: str(v.code), p_title: str(v.title), p_criteria: str(v.criteria) })} />}>
      <Grid rows={q.data?.rules} empty="No rules." cols={[{ label: "Rule", render: (r) => <><b>{r.rule_code}</b> v{r.version}<span className="block text-xs text-foreground-500">{r.title}</span></> },
        { label: "Status", render: (r) => <Pill map={RULE} value={r.verification_status} /> }, { label: "Legal reference", render: (r) => [r.legal_reference, r.clause].filter(Boolean).join(" · ") || "To be verified" },
        { label: "Effective", render: (r) => r.effective_from ? `${day(r.effective_from)}${r.effective_to ? ` – ${day(r.effective_to)}` : ""}` : "—" }, { label: "Verified", render: (r) => r.verified_at ? `${r.verified_by_name ?? ""} ${day(r.verified_at)}` : "" },
        { label: "", render: (r) => <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
          {r.verification_status === "unverified" ? <ActionForm label="Verify" variant="primary" testId="acm-rule-verify" disabledWhy={who} intro="Record the legal source you checked. Verifying re-assesses every held commission."
            fields={verifyFields(String(r.rule_code))}
            onRun={(v) => acmDo("acm_regulatory_rule_verify", { p_id: r.id, p_data: { legalReference: str(v.legalReference), clause: str(v.clause), effectiveFrom: str(v.effectiveFrom), effectiveTo: str(v.effectiveTo), evidence: str(v.evidence),
              criteria: str(v.criteria), exceptionCriteria: str(v.exceptionCriteria) } })} /> : null}
          {r.verification_status !== "retired" ? <ActionForm label="Retire" disabledWhy={who} fields={[{ key: "reason", label: "Reason", required: true }]} onRun={(v) => acmDo("acm_regulatory_rule_retire", { p_id: r.id, p_reason: str(v.reason) })} /> : null}
        </span> }]} />
    </Box>
    <Box title="Commission on hold or prohibited" testId="acm-regulatory-holds">
      <Grid rows={q.data?.regulatory} rowKey={(r) => `${r.enrolmentId}:${r.rule}`} empty="Nothing held." cols={[
        { label: "Student", render: (r) => <>{r.student}<span className="block text-xs text-foreground-500">{r.studentNumber} · {r.course}</span></> }, { label: "Outcome", render: (r) => <Pill map={REG_OUTCOME} value={r.outcome} /> },
        { label: "Why", render: (r) => r.reason }, { label: "Rule", render: (r) => `${r.rule} v${r.ruleVersion}${r.verified ? "" : " (unverified)"}` }, { label: "Held receipts", render: (r) => aud(r.heldAmount), className: "text-right" },
        { label: "", render: (r) => <span onClick={(e) => e.stopPropagation()}><RegulatoryDecide enrolmentId={r.enrolmentId} rules={q.data?.rules} disabledWhy={who} /></span> }]} />
      <p className="text-xs text-foreground-500">Previous-study facts and the Standard 7 decision are recorded on the student's record (Commission section of the Qualification).</p>
    </Box>
  </div>;
}

/** A documented Standard 4 decision for one enrolment (RTO Manager / CEO). */
export function RegulatoryDecide({ enrolmentId, rules, disabledWhy }: { enrolmentId: string; rules: Row[] | undefined; disabledWhy: string | null }) {
  const options = (rules ?? []).filter((r) => r.verification_status !== "retired").map((r) => [r.id, `${r.rule_code} v${r.version} (${r.verification_status})`] as [string, string]);
  return <ActionForm label="Document a decision" testId="acm-regulatory-decide" disabledWhy={disabledWhy} fields={[{ key: "rule", label: "Rule", type: "select", options },
    { key: "outcome", label: "Outcome", type: "select", options: [["not_engaged", "Restriction not engaged"], ["permitted_exception", "Permitted exception"], ["prohibited", "Prohibited (rule verified only)"]] },
    { key: "exception", label: "Exception code (permitted exception)" }, { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "evidence", label: "Evidence", required: true }]}
    onRun={(v) => acmDo("acm_regulatory_decide", { p_enrolment: enrolmentId, p_rule: str(v.rule), p_outcome: v.outcome, p_reason: str(v.reason), p_evidence: str(v.evidence), p_exception: str(v.exception) })} />;
}

export function ReassignmentsView() {
  const roles = useRoles();
  const q = useAcm<Row>("acm_admin_queues");
  return <div className="space-y-3">
    <Note>{brandText("Moving a student to another consultant of the same agency needs one SLIT admin approval. Moving a student to another agency needs the RTO Manager, then the CEO (Finance › Payments › Approvals); the regulatory checks run before and are shown to both. Commission already earned and locked batches stay with the original agency.")}</Note>
    <div><ActionForm label="Ask for a reassignment" icon="ri-user-shared-line" testId="acm-reassign-new" disabledWhy={needs(roles, "admin", "rto_manager", "ceo", "accountant")}
      fields={[{ key: "application", label: "Application id", required: true }, { key: "toAgency", label: "New agency id (blank = same agency)" }, { key: "toConsultant", label: "New consultant (portal profile id)" },
        { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "evidence", label: "Evidence (signed student request)" }]}
      onRun={(v) => acmDo("acm_reassignment_request", { p_application: str(v.application), p_to_agency: str(v.toAgency), p_to_consultant: str(v.toConsultant), p_reason: str(v.reason), p_evidence: str(v.evidence) })} /></div>
    <ErrorBox text={q.error} />
    <Grid testId="acm-reassignments" rows={q.data?.reassignments} empty="No reassignments." cols={[
      { label: "Application", render: (r) => <Link to={`/admin/applications/${r.application_id}`} onClick={(e) => e.stopPropagation()} className="text-primary-700 hover:underline">{r.application?.reference ?? "Application"}<span className="block text-xs text-foreground-500">{r.application?.student}</span></Link> },
      { label: "Kind", render: (r) => r.kind === "cross_agency" ? "To another agency" : "Within the agency" },
      { label: "From", render: (r) => `${r.fromAgency ?? ""}${r.fromConsultant ? ` · ${r.fromConsultant}` : ""}` }, { label: "To", render: (r) => `${r.toAgency ?? ""}${r.toConsultant ? ` · ${r.toConsultant}` : ""}` },
      { label: "Reason", render: (r) => r.reason }, { label: "Status", render: (r) => <Pill map={GENERIC} value={r.status} /> },
      { label: "Approvals", render: (r) => (r.approvals ?? []).map((a: Row) => `${a.role.replace("_", " ")}: ${a.status}${a.by ? ` (${a.by})` : ""}`).join(" → ") || brandText("SLIT admin") },
      { label: "", render: (r) => r.status === "pending" && r.kind === "within_agency" ? <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
        <ActionForm label="Approve" variant="primary" testId="acm-reassign-approve" disabledWhy={needs(roles, "admin")} fields={[{ key: "comment", label: "Comment" }]} onRun={(v) => acmDo("acm_reassignment_decide", { p_id: r.id, p_decision: "approve", p_comment: str(v.comment) })} />
        <ActionForm label="Reject" disabledWhy={needs(roles, "admin")} fields={[{ key: "comment", label: "Reason", required: true }]} onRun={(v) => acmDo("acm_reassignment_decide", { p_id: r.id, p_decision: "reject", p_comment: str(v.comment) })} />
      </span> : r.status === "pending" ? <Link to="/admin/finance/payments?view=approvals" className="text-xs text-primary-700 underline" onClick={(e) => e.stopPropagation()}>In Approvals</Link> : null },
    ]} />
  </div>;
}

export function ComplianceView() {
  const roles = useRoles();
  const q = useAcm<Row>("acm_admin_registers");
  const d = q.data;
  const agencies = useAcm<Row[]>("acm_admin_agencies");
  const agencyOptions: [string, string][] = [["", "All agencies"], ...(agencies.data ?? []).filter((a) => !a.isDirect).map((a) => [a.id, a.name] as [string, string])];
  return <div className="space-y-4">
    <ErrorBox text={q.error} />
    <Box title="Compliance register (all agencies)" testId="acm-compliance">
      <Grid rows={d?.compliance} empty="Nothing recorded." cols={[{ label: "Agency", render: (r) => r.agencyName }, { label: "Kind", render: (r) => say(r.kind) },
        { label: "Title", render: (r) => r.title ?? "Restricted" }, { label: "Status", render: (r) => <Pill map={GENERIC} value={r.status} /> }, { label: "Due", render: (r) => day(r.due_on) },
        { label: "Owner", render: (r) => r.owner_name ?? "" }]} />
      <p className="text-xs text-foreground-500">Add entries and risk ratings on each agency (Agencies tab). Complaints are restricted by default.</p>
    </Box>

    <Box title="Regulatory submissions (PRISMS, manual)" testId="acm-submissions" actions={<ActionForm label="Prepare a submission" disabledWhy={needs(roles, "rto_manager", "ceo", "admin", "accountant")}
      intro="Takes a fingerprinted snapshot of the paid commission for the period. Submitting to PRISMS stays manual; record the reference after."
      fields={[{ key: "kind", label: "Kind", type: "select", options: [["prisms_commission", "PRISMS: commission paid"], ["prisms_agent_details", "PRISMS: agent details"], ["tps", "TPS"], ["other", "Other"]] },
        { key: "agencyId", label: "Agency", type: "select", options: agencyOptions }, { key: "periodStart", label: "From", type: "date", required: true }, { key: "periodEnd", label: "To", type: "date", required: true }, { key: "note", label: "Note" }]}
      onRun={(v) => acmDo("acm_submission_save", { p_data: { kind: v.kind, agencyId: str(v.agencyId), periodStart: str(v.periodStart), periodEnd: str(v.periodEnd), note: str(v.note) } })} />}>
      <Grid rows={d?.submissions} empty="No submissions." cols={[{ label: "Kind", render: (r) => say(r.kind) }, { label: "Agency", render: (r) => r.agencyName ?? "All" },
        { label: "Period", render: (r) => `${day(r.period_start)} – ${day(r.period_end)}` }, { label: "Rows", render: (r) => r.rows }, { label: "Snapshot", render: (r) => <code className="text-xs">{String(r.snapshot_sha ?? "").slice(0, 12)}</code> },
        { label: "Status", render: (r) => <Pill map={GENERIC} value={r.status} /> }, { label: "Submitted", render: (r) => r.submitted_on ? `${day(r.submitted_on)} ${r.reference ?? ""}` : "" },
        { label: "", render: (r) => ["draft", "submitted"].includes(r.status) ? <span onClick={(e) => e.stopPropagation()}><ActionForm label={r.status === "draft" ? "Record as submitted" : "Record the outcome"} disabledWhy={needs(roles, "rto_manager", "ceo", "admin", "accountant")}
          fields={[{ key: "status", label: "Status", type: "select", options: r.status === "draft" ? [["submitted", "Submitted"], ["cancelled", "Cancelled"]] : [["accepted", "Accepted"], ["rejected", "Rejected"]] },
            { key: "submittedOn", label: "Date", type: "date", initial: melbourneToday() }, { key: "reference", label: "Government reference" }, { key: "evidence", label: "Evidence" }]}
          onRun={(v) => acmDo("acm_submission_save", { p_data: { id: r.id, status: v.status, submittedOn: str(v.submittedOn), reference: str(v.reference), evidence: str(v.evidence) } })} /></span> : null }]} />
    </Box>

    <Box title="Agent benefits register (paid commission)" testId="acm-benefits">
      <Grid rows={d?.benefits} empty="No commission paid yet." cols={[{ label: "Paid", render: (r) => day(r.paidOn) }, { label: "Agency", render: (r) => r.agencyName }, { label: "Type", render: (r) => say(r.type) },
        { label: "Description", render: (r) => r.description }, { label: "Amount", render: (r) => aud(r.amount), className: "text-right" }, { label: "GST", render: (r) => aud(r.gst), className: "text-right" },
        { label: "Batch", render: (r) => r.batch ?? "" }, { label: "Source", render: (r) => say(r.source) }]} />
    </Box>

    <Box title="Information sharing with agencies" testId="acm-sharing" actions={<ActionForm label="Record an authorisation" disabledWhy={needs(roles, "admin", "rto_manager", "ceo")} fields={[
      { key: "studentId", label: "Student id", required: true }, { key: "agencyId", label: "Agency", type: "select", options: agencyOptions.slice(1), required: true }, { key: "purpose", label: "Purpose", required: true },
      { key: "lawfulBasis", label: "Lawful basis", required: true }, { key: "evidence", label: "Consent evidence" }, { key: "startsOn", label: "From", type: "date" }, { key: "endsOn", label: "To", type: "date" }]}
      onRun={(v) => acmDo("acm_sharing_record", { p_data: { studentId: str(v.studentId), agencyId: str(v.agencyId), purpose: str(v.purpose), lawfulBasis: str(v.lawfulBasis), evidence: str(v.evidence), startsOn: str(v.startsOn), endsOn: str(v.endsOn) } })} />}>
      <Grid rows={d?.sharing} empty="None recorded." cols={[{ label: "Student", render: (r) => r.student }, { label: "Agency", render: (r) => r.agencyName }, { label: "Purpose", render: (r) => r.purpose },
        { label: "Basis", render: (r) => say(r.lawful_basis) }, { label: "Status", render: (r) => r.withdrawn_at ? `Withdrawn ${day(r.withdrawn_at)}` : "In force" },
        { label: "", render: (r) => !r.withdrawn_at ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Withdraw" disabledWhy={needs(roles, "admin", "rto_manager", "ceo")} fields={[{ key: "reason", label: "Reason", required: true }]}
          onRun={(v) => acmDo("acm_sharing_withdraw", { p_id: r.id, p_reason: str(v.reason) })} /></span> : null }]} />
    </Box>

    <Box title={brandText("Service targets (Melbourne business days)")} testId="acm-sla" actions={<ActionForm label="Start a target" disabledWhy={needs(roles, "admin", "rto_manager", "ceo", "accountant")} fields={[
      { key: "application", label: "Application id", required: true }, { key: "milestone", label: "Milestone", type: "select", options: [["assessment", "Application assessment"], ["loo", "Letter of Offer"], ["documents", "Document review"], ["coe_voe", "CoE / VoE"]] }]}
      onRun={(v) => acmDo("acm_sla_start", { p_application: str(v.application), p_milestone: v.milestone })} />}>
      <Grid rows={d?.sla} empty="No service targets running." cols={[{ label: "Application", render: (r) => `${r.reference ?? ""} ${r.student ?? ""}` }, { label: "Agency", render: (r) => r.agencyName ?? "" },
        { label: "Milestone", render: (r) => say(r.milestone) }, { label: "Due", render: (r) => day(r.due) }, { label: "Status", render: (r) => <><Pill map={GENERIC} value={r.status} />{r.pause_reason ? <span className="block text-xs text-foreground-500">{r.pause_reason}</span> : null}</> },
        { label: "", render: (r) => ["running", "paused"].includes(r.status) ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Update" disabledWhy={needs(roles, "admin", "rto_manager", "ceo", "accountant")}
          fields={[{ key: "action", label: "Action", type: "select", options: r.status === "running" ? [["complete", "Done"], ["pause", brandText("Pause (waiting for someone outside SLIT)")], ["cancel", "Cancel"]] : [["resume", "Resume"], ["complete", "Done"], ["cancel", "Cancel"]] },
            { key: "reason", label: brandText("What SLIT is waiting for (pause)") }]} onRun={(v) => acmDo("acm_sla_update", { p_id: r.id, p_action: v.action, p_reason: str(v.reason) })} /></span> : null }]} />
    </Box>

    <Box title="Retention (no automatic deletion)" testId="acm-retention" actions={<span className="flex flex-wrap gap-2">
      <ActionForm label="Set a retention policy" disabledWhy={needs(roles, "rto_manager", "ceo", "accountant")} fields={[{ key: "recordType", label: "Record type", required: true, placeholder: "commission_batches" },
        { key: "retentionYears", label: "Years", type: "number", required: true }, { key: "triggerEvent", label: "Counted from" }, { key: "basis", label: "Basis (law / advice)" }, { key: "evidence", label: "Evidence" },
        { key: "verify", label: "Verified (the source was checked)", type: "checkbox" }]}
        onRun={(v) => acmDo("acm_retention_save", { p_data: { recordType: str(v.recordType), retentionYears: num(v.retentionYears), triggerEvent: str(v.triggerEvent), basis: str(v.basis), evidence: str(v.evidence), verify: Boolean(v.verify) } })} />
      <ActionForm label="Place a hold" disabledWhy={needs(roles, "rto_manager", "ceo", "accountant")} fields={[{ key: "recordType", label: "Record type", required: true }, { key: "recordId", label: "Record id", required: true },
        { key: "reason", label: "Reason (investigation, complaint, legal)", required: true }]}
        onRun={(v) => acmDo("acm_retention_hold", { p_data: { recordType: str(v.recordType), recordId: str(v.recordId), reason: str(v.reason) } })} />
      <ActionForm label="Disposal decision" disabledWhy={needs(roles, "ceo")} intro="Records the decision only; nothing is deleted automatically. Refused while the policy is unverified or a hold applies."
        fields={[{ key: "recordType", label: "Record type", required: true }, { key: "recordId", label: "Record id", required: true }, { key: "reason", label: "Reason", required: true }]}
        onRun={(v) => acmDo("acm_disposal_decide", { p_record_type: str(v.recordType), p_record_id: str(v.recordId), p_reason: str(v.reason) })} />
    </span>}>
      <Grid rows={d?.retention} empty="No policy yet." cols={[{ label: "Record type", render: (r) => say(r.record_type) }, { label: "Years", render: (r) => r.retention_years }, { label: "From", render: (r) => (r.trigger_event ? say(r.trigger_event) : "") },
        { label: "Basis", render: (r) => (r.basis ? say(r.basis) : "") }, { label: "Status", render: (r) => <Pill map={GENERIC} value={r.verification_status} /> }]} />
      <Grid rows={d?.retentionHolds} empty="No holds." cols={[{ label: "Record", render: (r) => `${r.record_type} ${String(r.record_id).slice(0, 8)}` }, { label: "Reason", render: (r) => r.reason },
        { label: "Placed", render: (r) => `${day(r.placed_at)} ${r.placed_by_name ?? ""}` }, { label: "Released", render: (r) => r.released_at ? day(r.released_at) : "" },
        { label: "", render: (r) => !r.released_at ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Release" disabledWhy={needs(roles, "rto_manager", "ceo", "accountant")} fields={[{ key: "reason", label: "Reason", required: true }]}
          onRun={(v) => acmDo("acm_retention_hold", { p_data: { releaseId: r.id, reason: str(v.reason) } })} /></span> : null }]} />
      <Grid rows={d?.disposals} empty="No disposal decisions." cols={[{ label: "Record", render: (r) => `${say(r.record_type)} ${String(r.record_id).slice(0, 8)}` }, { label: "Decision", render: (r) => say(r.decision) },
        { label: "Reason", render: (r) => r.reason }, { label: "By", render: (r) => `${r.decided_by_name ?? ""} ${day(r.decided_at)}` }]} />
    </Box>
  </div>;
}
