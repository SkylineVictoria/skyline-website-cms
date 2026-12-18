// ACM-FR-04/09/10, BR-001..011, BR-024..030 (client 2026-12-10): receipts waiting for the Accountant's reconciliation (commission arises
// only from reconciled payment allocations), the commission transactions, and variations of locked commission with their recovery.
// rule-policy: technical acm-ui 2026-12-10 client (ACM): display and forms; every rule is checked by the acm_* functions.
import { useState } from "react";
import { Link } from "react-router-dom";
import { Field, Select } from "@/pages/admin/components/ui";
import { COMPONENT, ELIGIBILITY, RECOVERY, VARIATION_STATUS, acmDo, aud, say } from "@/lib/acm";
import { ActionForm, Box, ErrorBox, Grid, Note, Pill, day, num, str, useAcm } from "./kit";
import { needs, useRoles } from "./roles";

type Row = Record<string, any>;  
const student = (id: unknown, name: unknown, number?: unknown) => id
  ? <Link to={`/admin/students/${String(id)}`} onClick={(e) => e.stopPropagation()} className="text-primary-700 hover:underline">{String(name ?? "Student")}{number ? <span className="block text-xs text-foreground-500">{String(number)}</span> : null}</Link>
  : <>{String(name ?? "—")}</>;

export function ReceiptsView() {
  const roles = useRoles();
  const q = useAcm<Row>("acm_admin_registers");
  return <div className="space-y-3">
    <Note>Commission is calculated only on payments matched with the bank. Stripe payments are matched automatically when their payout settles; manual payments (bank transfer, cash, cheque) are matched here by the Accountant. Gross amounts are used, before Stripe fees.</Note>
    <ErrorBox text={q.error} />
    <Grid testId="acm-receipts" rows={q.data?.reconcile} empty="Every received payment is reconciled." cols={[
      { label: "Paid", render: (r) => day(r.paidAt) }, { label: "Student", render: (r) => student(r.studentId, r.student) }, { label: "Agency", render: (r) => r.agency ?? "Direct" },
      { label: "What", render: (r) => r.description ?? "" }, { label: "Method", render: (r) => [r.source, r.method].filter(Boolean).join(" · ") }, { label: "Reference", render: (r) => r.reference ?? "" },
      { label: "Amount", render: (r) => aud(r.amount), className: "text-right" },
      { label: "", render: (r) => <span onClick={(e) => e.stopPropagation()}><ActionForm label="Reconcile" variant="primary" testId="acm-reconcile" disabledWhy={needs(roles, "accountant")}
        fields={[{ key: "note", label: "Matched with (bank statement line or reference)", required: true }]} onRun={(v) => acmDo("acm_payment_reconcile", { p_payment: r.id, p_note: str(v.note) })} /></span> }]} />
  </div>;
}

export function TransactionsView() {
  const [status, setStatus] = useState(""); const [processing, setProcessing] = useState(""); const [agencyId, setAgencyId] = useState("");
  const agencies = useAcm<Row[]>("acm_admin_agencies");
  const q = useAcm<Row[]>("acm_transactions_list", { p_filters: { status, processing, agencyId, limit: 500 } });
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3 text-sm">
      <label>Agency<Select value={agencyId} onChange={(e) => setAgencyId(e.target.value)}><option value="">All</option>{(agencies.data ?? []).filter((a) => !a.isDirect).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></label>
      <label>Eligibility<Select value={status} onChange={(e) => setStatus(e.target.value)} data-testid="acm-txn-status"><option value="">Any</option>{Object.entries(ELIGIBILITY).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</Select></label>
      <label>Payment run<Select value={processing} onChange={(e) => setProcessing(e.target.value)}><option value="">Any</option><option value="unbatched">Not in a run yet</option><option value="reserved">In a draft run</option><option value="final">In an approved run</option></Select></label>
    </div>
    <ErrorBox text={q.error} />
    <Grid testId="acm-transactions" rows={q.data} rowKey={(r) => r.transactionId} empty="No commission transactions." cols={[
      { label: "Code", render: (r) => <code className="text-xs">{r.transactionCode}</code> }, { label: "Agency", render: (r) => r.agencyName },
      { label: "Student", render: (r) => student(r.studentId, r.studentName, r.studentNumber) }, { label: "Consultant", render: (r) => r.consultantName ?? "" },
      { label: "Qualification", render: (r) => r.courseCode ?? "" },
      { label: "Fee", render: (r) => <>{COMPONENT[r.feeCategory] ?? say(r.feeCategory)}{r.instalmentSeq ? <span className="block text-xs text-foreground-500">instalment {r.instalmentSeq}</span> : null}</> },
      { label: "Received", render: (r) => aud(r.gross), className: "text-right" },
      { label: "Eligibility", render: (r) => <><Pill map={ELIGIBILITY} value={r.eligibility} />{r.reasonCode ? <span className="block text-xs text-foreground-500">{r.reasonCode} {r.reasonLabel ?? ""}</span> : null}{r.hold ? <span className="block text-xs text-amber-700">{r.hold}</span> : null}</> },
      { label: "Rate", render: (r) => r.rate != null ? `${r.rate}%` : "" }, { label: "Commission", render: (r) => aud(r.exGst), className: "text-right" }, { label: "GST", render: (r) => aud(r.gst), className: "text-right" },
      { label: "Total", render: (r) => aud(r.total), className: "text-right" }, { label: "Payment run", render: (r) => r.batch ?? (r.processing === "unbatched" ? "Not in a run yet" : r.processing) },
    ]} />
  </div>;
}

export function VariationsView() {
  const roles = useRoles();
  const q = useAcm<Row>("acm_admin_queues");
  const acct = needs(roles, "accountant");
  return <div className="space-y-3">
    <Note>An approved payment run never changes. A correction, refund or eligibility change after approval is a variation (VAR_CB_…): proposed by the Accountant, authorised by the RTO Manager or CEO in Approvals,
      approved by the agency, then applied to the agency's next run. A refund after payment proposes a clawback; how it is recovered follows the agreement (deduction, direct repayment, or pending review when the agreement is unclear).
      Withdrawal, cancellation or transfer alone never claws back commission.</Note>
    <VariationNew disabledWhy={acct} />
    <ErrorBox text={q.error} />
    <Grid testId="acm-variations" rows={q.data?.variations} empty="No variations." cols={[
      { label: "Code", render: (v) => <b>{v.code}</b> }, { label: "Agency", render: (v) => v.agencyName }, { label: "Payment run", render: (v) => v.batch },
      { label: "Type", render: (v) => <>{v.type}{v.is_clawback ? <span className="block text-xs text-red-700">clawback</span> : null}</> }, { label: "Reason", render: (v) => v.reason },
      { label: "Original", render: (v) => aud(v.original_net), className: "text-right" }, { label: "Revised", render: (v) => aud(v.revised_net), className: "text-right" },
      { label: "Change (incl. GST)", render: (v) => aud(v.delta_total), className: "text-right" }, { label: "Status", render: (v) => <Pill map={VARIATION_STATUS} value={v.status} /> },
      { label: "Recovery", render: (v) => v.ledger ? <>{RECOVERY[v.ledger.recovery_method] ?? say(v.ledger.status)}<span className="block text-xs text-foreground-500">outstanding {aud(v.ledger.outstanding)}</span></> : "" },
      { label: "", render: (v) => ["proposed", "returned"].includes(v.status) ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Send for approval" testId="acm-variation-send" disabledWhy={acct}
        onRun={() => acmDo("acm_variation_send", { p_id: v.id })} /></span> : null },
    ]} />
    <p className="text-xs text-foreground-500">Authorisation by type is in Finance › Payments › Approvals; the CEO decides how a pending-review recovery is made (Agencies › the agency › Recovery ledgers).</p>
  </div>;
}

/** Propose a variation: pick the agency, then one of its approved payment runs, then the line (student, payment and amount); no ids to type. */
function VariationNew({ disabledWhy }: { disabledWhy: string | null }) {
  const [agency, setAgency] = useState(""); const [run, setRun] = useState(""); const [line, setLine] = useState("");
  const agencies = useAcm<Row[]>("acm_admin_agencies");
  const runs = useAcm<Row[]>(agency ? "acm_batches_list" : null, { p_filters: { agencyId: agency, status: "locked" } });
  const detail = useAcm<Row>(run ? "acm_batch_detail" : null, { p_batch: run });
  const cbRuns = (runs.data ?? []).filter((r) => r.type === "CB");
  const lines = ((detail.data?.lines ?? []) as Row[]).filter((l) => l.source_type === "transaction");
  const chosen = lines.find((l) => l.id === line);
  return <Box title="Propose a variation" testId="acm-variation-new">
    <div className="grid gap-3 sm:grid-cols-3">
      <Field label="Agency"><Select value={agency} onChange={(e) => { setAgency(e.target.value); setRun(""); setLine(""); }} data-testid="acm-variation-agency" disabled={Boolean(disabledWhy)}>
        <option value="">Choose the agency</option>{(agencies.data ?? []).filter((a) => !a.isDirect).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field>
      <Field label="Approved payment run" hint={agency && runs.data && !cbRuns.length ? "This agency has no approved commission run yet." : undefined}>
        <Select value={run} onChange={(e) => { setRun(e.target.value); setLine(""); }} disabled={!agency || !cbRuns.length} data-testid="acm-variation-run">
          <option value="">Choose the run</option>{cbRuns.map((r) => <option key={r.id} value={r.id}>{`${r.display_name} · ${day(r.period_start)} – ${day(r.period_end)} · ${aud(r.totals?.payable)}`}</option>)}</Select></Field>
      <Field label="Line"><Select value={line} onChange={(e) => setLine(e.target.value)} disabled={!run || !lines.length} data-testid="acm-variation-line">
        <option value="">Choose the line</option>{lines.map((l) => <option key={l.id} value={l.id}>{`#${l.line_no} ${l.snapshot?.studentName ?? ""} · ${COMPONENT[l.snapshot?.feeCategory] ?? say(l.snapshot?.feeCategory ?? "")}${l.snapshot?.instalmentSeq ? ` instalment ${l.snapshot.instalmentSeq}` : ""} · paid ${aud(l.gross_received)} · commission ${aud(l.total)}`}</option>)}</Select></Field>
    </div>
    <ErrorBox text={runs.error || detail.error} />
    {disabledWhy ? <p className="text-xs text-foreground-500">{disabledWhy}</p> : null}
    {chosen ? <ActionForm key={chosen.id} label="Propose the variation" variant="primary" testId="acm-variation-propose" disabledWhy={disabledWhy}
      intro={<>Line #{chosen.line_no}: {chosen.snapshot?.studentName ?? ""}, commission {aud(chosen.ex_gst)} before GST ({aud(chosen.total)} with GST).</>}
      fields={[{ key: "type", label: "Type", type: "select", options: [["error", "Correction of an error"], ["eligibility", "Eligibility change"], ["rate_contract", "Rate / contract change"], ["refund", "Refund"], ["other", "Other"]] },
        { key: "revised", label: "Revised commission (ex GST)", type: "number", required: true }, { key: "reasonCode", label: "Reason code (NC01-NC06 when it stops being commissionable)" },
        { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "evidence", label: "Evidence" }]}
      onRun={(v) => acmDo("acm_variation_propose", { p_line: chosen.id, p_type: v.type, p_revised_net: num(v.revised), p_reason: str(v.reason), p_evidence: str(v.evidence), p_reason_code: str(v.reasonCode) })}
      done={() => <span className="text-xs text-emerald-700">Variation proposed: send it for approval from the list below.</span>} /> : null}
  </Box>;
}
