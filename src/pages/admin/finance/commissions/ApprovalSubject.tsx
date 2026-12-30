// ACM (client 2026-12-10, CEO 10 Dec): what an ACM approval is about, shown in Finance › Payments › Approvals: a variation of locked
// commission (authorised by the RTO Manager or CEO by type) or a move of a student to another agency (RTO Manager, then CEO) with the
// regulatory checks that ran before the first step.
// rule-policy: technical acm-ui 2026-12-10 client (ACM): display of database values.
import { rtoZone } from "@/lib/brandText";
import { RECOVERY, REG_OUTCOME, VARIATION_STATUS, aud, statusOf, say } from "@/lib/acm";
import { Details, ErrorBox, Pill, useAcm } from "./kit";

type Row = Record<string, any>;  

export default function AcmApprovalSubject({ type, id }: { type: string; id: string }) {
  const q = useAcm<Row>("acm_admin_queues");
  if (!q.data) return <ErrorBox text={q.error} />;
  if (type === "acm_variation") {
    const v = (q.data.variations as Row[]).find((x) => x.id === id);
    if (!v) return <p className="text-sm">Variation not found.</p>;
    return <Details items={[["Variation", v.code], ["Agency", v.agencyName], ["Locked batch", v.batch], ["Type", `${v.type}${v.is_clawback ? " (clawback: the batch was paid)" : ""}`],
      ["Reason", `${v.reason_code ? `${v.reason_code} ` : ""}${v.reason}`], ["Evidence", v.evidence], ["Commission (ex GST)", `${aud(v.original_net)} → ${aud(v.revised_net)}`],
      ["Change incl. GST", <b key="d">{aud(v.delta_total)} (GST {aud(v.delta_gst)})</b>], ["Status", <Pill key="s" map={VARIATION_STATUS} value={v.status} />],
      ["Recovery", v.ledger ? `${RECOVERY[v.ledger.recovery_method] ?? say(v.ledger.status)} · outstanding ${aud(v.ledger.outstanding)}` : "After agency approval (per the agreement)"]]} />;
  }
  const r = (q.data.reassignments as Row[]).find((x) => x.id === id);
  if (!r) return <p className="text-sm">Reassignment not found.</p>;
  const check = r.regulatory_check ?? {};
  return <div className="space-y-3">
    <Details items={[["Application", `${r.application?.reference ?? ""} ${r.application?.student ?? ""}`], ["From", `${r.fromAgency ?? ""}${r.fromConsultant ? ` · ${r.fromConsultant}` : ""}`],
      ["To", `${r.toAgency ?? ""}${r.toConsultant ? ` · ${r.toConsultant}` : ""}`], ["Reason", r.reason], ["Evidence", r.evidence], ["Asked by", r.requested_by_name],
      ["Target agreement", check.targetAgreement ?? "none"], ["Target blocked", check.targetBlocked ?? "No"], ["Commission already final", `${aud(check.finalCommission)} (stays with the original agency)`],
      ["Commission not yet batched", aud(check.openCommission)]]} />
    <div className="text-sm"><p className="font-semibold">Regulatory checks (run {check.checkedAt ? new Date(check.checkedAt).toLocaleString("en-AU", { timeZone: rtoZone() }) : ""})</p>
      {(check.regulatory ?? []).length ? <ul className="list-disc pl-5">{(check.regulatory as Row[]).map((x) => <li key={x.enrolmentId}>{x.outcome?.result === "prohibited" ? "Prohibited" : x.outcome?.result === "pending" ? "Pending / on hold" : "Clear"}
        {(x.outcome?.assessments ?? []).map((a: Row) => ` · ${a.ruleCode} v${a.ruleVersion}${a.verified ? "" : " (unverified)"}: ${statusOf(REG_OUTCOME, a.outcome).label}`).join("")}</li>)}</ul>
        : <p>No enrolment yet.</p>}
      <p className="text-xs text-foreground-500">{check.note}</p></div>
  </div>;
}
