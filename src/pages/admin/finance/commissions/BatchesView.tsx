// ACM-FR-05..07, BR-012..023 (client 2026-12-10): CB / NCB batches per agency and cycle. SLIT (Accountant) generates, revises, submits and
// pays; the agency's administrator or accountant approves or disputes a revision (the first valid approval locks it, atomically), uploads
// the invoice; payment is a manual bank transfer with evidence and reconciliation. A locked batch never changes (variations instead).
// The batch opens in a drawer over the list (?open=<batch id>); BatchPanel is shared with the agency portal (side="agency").
// rule-policy: technical acm-ui 2026-12-10 client (ACM): display and forms; every rule is checked by the acm_* functions.
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { Select } from "@/pages/admin/components/ui";
import { BATCH_STATUS, COMPONENT, ELIGIBILITY, PAYMENT_STATUS, VARIATION_STATUS, acmDo, aud, openAcmDocument, uploadAcmDocument } from "@/lib/acm";
import { ActionForm, Box, Details, ErrorBox, Grid, Note, Pill, day, melbourneToday, num, str, useAcm, errText } from "./kit";
import { needs, useRoles } from "./roles";

type Row = Record<string, any>;  
const INVOICE = { pending: { label: "Checking", tone: "muted" }, valid: { label: "Valid", tone: "success" }, mismatch: { label: "Does not match (hold)", tone: "secondary" },
  duplicate: { label: "Possible duplicate", tone: "secondary" }, verified: { label: "Verified", tone: "success" }, superseded: { label: "Replaced", tone: "muted" }, rejected: { label: "Rejected", tone: "secondary" } } as const;
const ATTEMPT = { initiated: { label: "Started", tone: "accent" }, paid: { label: "Paid", tone: "success" }, reconciled: { label: "Reconciled", tone: "success" },
  failed: { label: "Failed", tone: "secondary" }, reversed: { label: "Reversed", tone: "secondary" }, uncertain: { label: "Uncertain", tone: "warn" } } as const;
const DISPUTE = { open: { label: "Open", tone: "warn" }, resolved: { label: "Resolved", tone: "success" }, rejected: { label: "Rejected", tone: "muted" }, escalated: { label: "Escalated", tone: "secondary" } } as const;

export default function BatchesView() {
  const roles = useRoles();
  const [params, setParams] = useSearchParams();
  const open = params.get("open");
  const [agencyId, setAgencyId] = useState(""); const [status, setStatus] = useState("");
  const agencies = useAcm<Row[]>("acm_admin_agencies");
  const list = useAcm<Row[]>("acm_batches_list", { p_filters: { agencyId, status } });
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });
  const options = (agencies.data ?? []).filter((a) => !a.isDirect);
  return <div className="space-y-3">
    <div className="flex flex-wrap items-end gap-3 rounded-lg border border-background-300 bg-background-50 p-3">
      <label className="text-sm">Agency<Select value={agencyId} onChange={(e) => setAgencyId(e.target.value)} data-testid="acm-batches-agency">
        <option value="">All agencies</option>{options.map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></label>
      <label className="text-sm">Status<Select value={status} onChange={(e) => setStatus(e.target.value)}><option value="">Any</option>
        {Object.entries(BATCH_STATUS).map(([k, s]) => <option key={k} value={k}>{s.label}</option>)}</Select></label>
      <span className="flex-1" />
      <ActionForm label="Generate batches" icon="ri-add-line" variant="primary" testId="acm-generate" disabledWhy={needs(roles, "accountant") ?? (agencyId ? null : "Choose the agency first.")}
        intro="Makes the CB and NCB draft batches of every closed cycle up to the date: reconciled, unbatched transactions only; held ones stay out."
        fields={[{ key: "day", label: "Cycles that closed on or before", type: "date", initial: melbourneToday(), required: true }]}
        onRun={(v) => acmDo("acm_batch_generate", { p_agency: agencyId, p_day: str(v.day) })}
        done={(r) => <span className="text-xs text-emerald-700">{Array.isArray((r as Row)?.batches) && (r as Row).batches.length ? `${(r as Row).batches.length} batch(es) made.` : "Nothing new to batch."}</span>} />
    </div>
    <ErrorBox text={list.error} />
    <BatchTable rows={list.data} onOpen={(r) => setOpen(r.id)} staff />
    {open ? <Drawer title="Commission batch" onClose={() => setOpen(null)} testId="acm-batch-drawer"><BatchPanel id={open} side="staff" /></Drawer> : null}
  </div>;
}

export function BatchTable({ rows, onOpen, staff = false }: { rows: Row[] | null; onOpen: (r: Row) => void; staff?: boolean }) {
  return <Grid testId="acm-batches" rows={rows} onOpen={onOpen} empty="No batches yet." cols={[
    { label: "Batch", render: (r) => <><b>{r.display_name}</b><span className="block text-xs text-foreground-500">{r.type === "CB" ? "Commissionable" : "Not commissionable (statement)"}</span></> },
    ...(staff ? [{ label: "Agency", render: (r: Row) => r.agencyName }] : []),
    { label: "Period", render: (r) => `${day(r.period_start)} – ${day(r.period_end)}` },
    { label: "Status", render: (r) => <><Pill map={BATCH_STATUS} value={r.status} />{r.stale ? <span className="block text-xs text-red-700">Changed since: rebuild</span> : null}</> },
    { label: "Payment", render: (r) => r.type === "CB" ? <><Pill map={PAYMENT_STATUS} value={r.onHold ? "on_hold" : r.payment_status} />{r.due_date ? <span className="block text-xs text-foreground-500">due {day(r.due_date)}</span> : null}</> : "—" },
    { label: "Lines", render: (r) => r.totals?.lines ?? 0, className: "text-right" },
    { label: "Payable", render: (r) => r.type === "CB" ? aud(r.totals?.payable) : "—", className: "text-right" },
    { label: "Revision", render: (r) => r.current_revision_no },
  ]} />;
}

/** One batch: totals, lines, revisions, approvals, disputes, invoice, holds, payments and variations, with the actions of the side. */
export function BatchPanel({ id, side }: { id: string; side: "staff" | "agency" }) {
  const roles = useRoles();
  const q = useAcm<Row>("acm_batch_detail", { p_batch: id });
  const b = q.data;
  const [docError, setDocError] = useState("");
  if (!b) return <div className="py-4"><ErrorBox text={q.error} />{q.error ? null : <p className="text-sm">Loading…</p>}</div>;
  const staff = side === "staff"; const cb = b.type === "CB"; const rev = (b.revisions ?? [])[0] ?? {};
  const acct = needs(roles, "accountant");
  const openDoc = (path: string) => { setDocError(""); void openAcmDocument(path).catch((e) => setDocError(errText(e))); };
  const latestInvoice = (b.invoices ?? [])[0];
  return <div className="space-y-4 py-4" data-testid="acm-batch-panel">
    <Details items={[["Batch", <b key="n" data-testid="acm-batch-name">{b.display_name}</b>], ["Agency", b.agencyName], ["Type", cb ? "Commissionable (CB)" : "Non-commissionable statement (NCB)"],
      ["Period", `${day(b.period_start)} – ${day(b.period_end)}`], ["Status", <Pill key="s" map={BATCH_STATUS} value={b.status} />],
      ["Payment", cb ? <Pill key="p" map={PAYMENT_STATUS} value={b.onHold ? "on_hold" : b.payment_status} /> : "—"], ["Due", day(b.due_date)],
      ["Locked", b.locked_at ? `${day(b.locked_at)} by ${b.locked_by_name ?? ""} (${b.locked_by_role ?? ""})` : "—"], ["Revision", `${b.current_revision_no}${b.stale ? " · changed since: rebuild before submitting" : ""}`],
      ["Content fingerprint", <code key="h" className="text-xs">{String(b.totals?.hash ?? "").slice(0, 16)}</code>]]} />
    {cb ? <div className="grid gap-3 sm:grid-cols-4" data-testid="acm-batch-totals">
      {[["Commission (ex GST)", rev.subtotal], ["Variations / recoveries", rev.variation_total], ["GST", rev.gst_total], ["Payable", rev.payable_total]].map(([k, val]) => <div key={String(k)} className="rounded border border-background-300 bg-white p-3">
        <p className="text-xs text-foreground-500">{k}</p><p className="text-lg font-semibold" data-testid={k === "Payable" ? "acm-batch-payable" : undefined}>{aud(val)}</p></div>)}
    </div> : <Note>A non-commissionable statement: it shows receipts that earn no commission and why. It is confirmed, never paid.</Note>}
    <ErrorBox text={docError} />

    {staff ? <div className="flex flex-wrap gap-2">
      {b.status === "draft" ? <>
        <ActionForm label="Submit to the agency" variant="primary" testId="acm-batch-submit" disabledWhy={acct ?? (b.stale ? "Rebuild the batch first (it changed since)." : null)} onRun={() => acmDo("acm_batch_submit", { p_batch: id })} />
        <ActionForm label="Remove lines / rebuild" testId="acm-batch-revise" disabledWhy={acct} intro="Removed lines go back to unbatched for a later cycle. Leave the list empty to rebuild with the current figures."
          fields={[{ key: "remove", label: "Line ids to remove (comma separated)" }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_batch_revise", { p_batch: id, p_remove: String(v.remove ?? "").split(",").map((s) => s.trim()).filter(Boolean), p_reason: str(v.reason) })} />
      </> : null}
      {["draft", "submitted", "disputed"].includes(b.status) ? <ActionForm label="Cancel the batch" variant="danger" disabledWhy={acct} intro="Its transactions are released for a later batch; the name is never reused."
        fields={[{ key: "reason", label: "Reason", type: "textarea", required: true }]} onRun={(v) => acmDo("acm_batch_cancel", { p_batch: id, p_reason: str(v.reason) })} /> : null}
      {b.status === "disputed" ? <ActionForm label="Revise after the dispute" disabledWhy={acct} fields={[{ key: "remove", label: "Line ids to remove (comma separated)" }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
        onRun={(v) => acmDo("acm_batch_revise", { p_batch: id, p_remove: String(v.remove ?? "").split(",").map((s) => s.trim()).filter(Boolean), p_reason: str(v.reason) })} /> : null}
    </div> : null}

    {!staff && b.status === "submitted" ? <Box title="Your decision" testId="acm-batch-decide">
      <p className="text-sm">Check every line. Approving locks this revision for payment (it cannot be changed afterwards). If something is wrong, dispute the line instead.</p>
      <div className="flex flex-wrap gap-2">
        <ActionForm label={`Approve revision ${b.current_revision_no}`} variant="primary" testId="acm-batch-approve" disabledWhy={b.canApprove ? null : "This revision cannot be approved (it changed since it was sent)."}
          fields={[{ key: "comment", label: "Comment" }]} onRun={(v) => acmDo("acm_batch_approve", { p_batch: id, p_revision: b.current_revision_no, p_comment: str(v.comment) })} />
        <ActionForm label="Dispute a line" testId="acm-batch-dispute" fields={[{ key: "line", label: "Line", type: "select", options: [["", "The whole batch"], ...(b.lines ?? []).map((l: Row) => [l.id, `#${l.line_no} ${l.snapshot?.studentName ?? ""} ${aud(l.total)}`] as [string, string])] },
          { key: "reason", label: "What is wrong", type: "textarea", required: true }, { key: "evidence", label: "Evidence" }]}
          onRun={(v) => acmDo("acm_batch_dispute", { p_batch: id, p_revision: b.current_revision_no, p_line: str(v.line), p_reason: str(v.reason), p_evidence: str(v.evidence) })} />
      </div>
    </Box> : null}

    <Box title={`Lines (revision ${b.current_revision_no})`} testId="acm-batch-lines">
      <Grid rows={b.lines} empty="No lines." cols={[
        { label: "#", render: (l) => l.line_no },
        { label: "Student", render: (l) => <>{l.snapshot?.studentName ?? (l.source_type === "recovery" ? "Recovery" : l.source_type === "variation" ? "Variation" : "—")}<span className="block text-xs text-foreground-500">{l.snapshot?.studentNumber ?? ""}</span></> },
        { label: "Consultant", render: (l) => l.snapshot?.consultantName ?? "" },
        { label: "Qualification", render: (l) => l.snapshot?.courseCode ?? "" },
        { label: "Fee", render: (l) => <>{COMPONENT[l.snapshot?.feeCategory] ?? l.snapshot?.feeCategory ?? l.source_type}{l.snapshot?.instalmentSeq ? <span className="block text-xs text-foreground-500">instalment {l.snapshot.instalmentSeq}</span> : null}</> },
        { label: "Received", render: (l) => aud(l.gross_received), className: "text-right" },
        { label: "Rate", render: (l) => l.rate != null ? `${l.rate}%` : "" },
        { label: cb ? "Commission" : "Reason", render: (l) => cb ? aud(l.ex_gst) : <><b>{l.reason_code}</b> {l.snapshot?.reasonLabel ?? ""}</> },
        ...(cb ? [{ label: "GST", render: (l: Row) => aud(l.gst), className: "text-right" }, { label: "Total", render: (l: Row) => aud(l.total), className: "text-right" }] : []),
        ...(staff ? [{ label: "Line id", render: (l: Row) => <code className="text-[10px] text-foreground-500">{String(l.id).slice(0, 8)}</code> }] : []),
      ]} />
    </Box>

    {(b.discrepancies ?? []).length ? <Box title="Disputes">
      <Grid rows={b.discrepancies} cols={[{ label: "Code", render: (d) => d.code }, { label: "Revision", render: (d) => d.revision_no }, { label: "Raised by", render: (d) => d.raised_by_name },
        { label: "Reason", render: (d) => d.reason }, { label: "Status", render: (d) => <Pill map={DISPUTE} value={d.status} /> }, { label: "Resolution", render: (d) => d.resolution ?? "" },
        ...(staff ? [{ label: "", render: (d: Row) => d.status === "open" ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Decide" testId="acm-dispute-decide" disabledWhy={acct}
          fields={[{ key: "outcome", label: "Outcome", type: "select", options: [["resolved", "Accepted: revise the batch"], ["rejected", "Rejected: the line stands"], ["escalated", "Escalate"]] }, { key: "note", label: "Note to the agency", type: "textarea", required: true }]}
          onRun={(v) => acmDo("acm_discrepancy_decide", { p_id: d.id, p_outcome: v.outcome, p_note: str(v.note) })} /></span> : null }] : [])]} />
    </Box> : null}

    {cb && b.status === "locked" ? <Box title="Invoice" testId="acm-batch-invoice" actions={side === "agency" ? <ActionForm label="Upload the invoice" variant="primary" testId="acm-invoice-upload"
      intro={<>The invoice must be for exactly {aud(rev.payable_total)} (GST {aud(rev.gst_total)}), show your ABN and a number not used before. A mismatch puts the payment on hold until a corrected invoice arrives.</>}
      fields={[{ key: "number", label: "Invoice number", required: true }, { key: "issueDate", label: "Invoice date", type: "date", required: true }, { key: "legalName", label: "Legal name on the invoice", required: true },
        { key: "abn", label: "ABN on the invoice" }, { key: "exGst", label: "Amount before GST", type: "number", required: true }, { key: "gst", label: "GST", type: "number", required: true },
        { key: "total", label: "Invoice total", type: "number", required: true }, { key: "file", label: "Invoice (PDF, JPG or PNG)", type: "file", required: true }]}
      onRun={async (v) => { const path = await uploadAcmDocument(b.agency_id, "invoices", v.file as File);
        return acmDo("acm_invoice_upload", { p_batch: id, p_data: { number: str(v.number), issueDate: str(v.issueDate), legalName: str(v.legalName), abn: str(v.abn), exGst: num(v.exGst), gst: num(v.gst), total: num(v.total), currency: "AUD", documentPath: path } }); }} />
      : <ActionForm label="Issue the RCTI" testId="acm-rcti-issue" disabledWhy={acct} intro="Only when RCTI is on globally and for this agency (CEO), with the agreement evidence." onRun={() => acmDo("acm_rcti_issue", { p_batch: id })} />}>
      <Grid rows={b.invoices} empty="No invoice yet." cols={[{ label: "Number", render: (i) => i.supplier_number }, { label: "Method", render: (i) => i.method === "rcti" ? "RCTI" : "Agency invoice" },
        { label: "Date", render: (i) => day(i.issue_date) }, { label: "Total", render: (i) => aud(i.total), className: "text-right" }, { label: "Check", render: (i) => <><Pill map={INVOICE} value={i.validation_status} />
          {Array.isArray(i.errors) && i.errors.length ? <span className="block text-xs text-red-700">{i.errors.join(" ")}</span> : null}</> },
        { label: "", render: (i) => <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>{i.document_path ? <button type="button" className="text-xs text-primary-700 underline" onClick={() => openDoc(i.document_path)}>Open</button> : null}
          {staff && ["valid", "duplicate", "mismatch"].includes(i.validation_status) && i.id === latestInvoice?.id ? <ActionForm label="Verify" testId="acm-invoice-verify" disabledWhy={acct} fields={[{ key: "note", label: "Note" }]}
            onRun={(v) => acmDo("acm_invoice_verify", { p_invoice: i.id, p_note: str(v.note) })} /> : null}</span> }]} />
    </Box> : null}

    {cb && b.status === "locked" ? <Box title="Holds" testId="acm-batch-holds" actions={staff ? <ActionForm label="Put on hold" disabledWhy={needs(roles, "accountant", "rto_manager", "ceo")} fields={[
      { key: "reason", label: "Reason", type: "textarea", required: true }, { key: "review", label: "Review on", type: "date", required: true }, { key: "evidence", label: "Evidence" }]}
      onRun={(v) => acmDo("acm_hold_apply", { p_batch: id, p_reason: str(v.reason), p_review: str(v.review), p_evidence: str(v.evidence) })} /> : null}>
      <Grid rows={b.holds} empty="No hold." cols={[{ label: "Reason", render: (h) => h.reason }, { label: "Since", render: (h) => `${day(h.applied_at)} ${h.applied_by_name ?? h.system_kind ?? ""}` },
        { label: "Review", render: (h) => day(h.review_date) }, { label: "Released", render: (h) => h.released_at ? `${day(h.released_at)} ${h.resolution ?? ""}` : "" },
        ...(staff ? [{ label: "", render: (h: Row) => !h.released_at && !h.system_kind ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Release" disabledWhy={needs(roles, "accountant", "rto_manager", "ceo")}
          fields={[{ key: "resolution", label: "Resolution", type: "textarea", required: true }]} onRun={(v) => acmDo("acm_hold_release", { p_hold: h.id, p_resolution: str(v.resolution) })} /></span> : null }] : [])]} />
    </Box> : null}

    {cb && b.status === "locked" ? <Box title="Payment" testId="acm-batch-payment">
      {staff && b.readiness ? b.readiness.ready ? <Note>Ready to pay {aud(b.readiness.amount)} by manual bank transfer to the verified account.</Note>
        : <Note tone="warn">Not ready to pay: {(b.readiness.blockers ?? []).join(" · ")}</Note> : null}
      {staff ? <div className="flex flex-wrap gap-2">
        <ActionForm label="Record the transfer" variant="primary" testId="acm-pay-initiate" disabledWhy={acct ?? (b.readiness?.ready ? null : "Not ready to pay (see above).")}
          intro="Manual bank transfer only, for the full locked amount (no partial or second payment)."
          fields={[{ key: "amount", label: "Amount (must equal the batch)", type: "number", required: true, initial: String(b.readiness?.amount ?? "") }]}
          onRun={(v) => acmDo("acm_payment_initiate", { p_batch: id, p_amount: num(v.amount), p_method: "manual_transfer", p_key: `${id}:${b.current_revision_no}:manual` })} />
      </div> : null}
      <Grid rows={b.payments} empty="No payment yet." cols={[{ label: "Started", render: (a) => `${day(a.initiated_at)} ${a.initiated_by_name ?? ""}` }, { label: "Amount", render: (a) => aud(a.amount), className: "text-right" },
        { label: "Status", render: (a) => <Pill map={ATTEMPT} value={a.status} /> }, { label: "Paid on", render: (a) => day(a.paid_on) }, { label: "Reference", render: (a) => a.bank_reference ?? "" },
        { label: "Evidence", render: (a) => <span className="flex flex-col gap-0.5">{(a.evidence ?? []).map((e: Row) => <button key={e.id} type="button" className="text-left text-xs text-primary-700 underline" onClick={() => openDoc(e.document_path)}>{e.evidence_type.replace(/_/g, " ")}</button>)}</span> },
        { label: "Reconciled", render: (a) => a.reconciliation ? `${day(a.reconciliation.settled_on)} ${a.reconciliation.settlement_reference ?? ""}` : "" },
        ...(staff ? [{ label: "", render: (a: Row) => <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
          {["initiated", "uncertain"].includes(a.status) ? <ActionForm label="Mark paid" testId="acm-pay-paid" disabledWhy={acct} fields={[{ key: "paidOn", label: "Paid on", type: "date", required: true, initial: melbourneToday() }, { key: "reference", label: "Bank reference", required: true }]}
            onRun={(v) => acmDo("acm_payment_mark_paid", { p_attempt: a.id, p_paid_on: str(v.paidOn), p_reference: str(v.reference) })} /> : null}
          {["initiated", "paid", "uncertain"].includes(a.status) ? <ActionForm label="Add evidence" testId="acm-pay-evidence" disabledWhy={acct} fields={[{ key: "type", label: "Evidence", type: "select", options: [["receipt", "Payment receipt"], ["remittance", "Remittance advice"], ["screenshot", "Bank screenshot"], ["bank_confirmation", "Bank statement / confirmation"]] },
            { key: "file", label: "File (PDF, JPG or PNG)", type: "file", required: true }]}
            onRun={async (v) => { const path = await uploadAcmDocument(b.agency_id, "evidence", v.file as File); return acmDo("acm_payment_evidence_add", { p_attempt: a.id, p_type: v.type, p_path: path }); }} /> : null}
          {a.status === "paid" ? <ActionForm label="Reconcile with the bank" testId="acm-pay-reconcile" disabledWhy={acct} intro="Needs a bank confirmation / statement evidence; the amount must match."
            fields={[{ key: "reference", label: "Statement reference", required: true }, { key: "amount", label: "Amount on the statement", type: "number", required: true }, { key: "settledOn", label: "Settled on", type: "date", required: true },
              { key: "evidence", label: "Evidence", type: "select", options: (a.evidence ?? []).map((e: Row) => [e.id, `${e.evidence_type} ${day(e.uploaded_at)}`] as [string, string]) }]}
            onRun={(v) => acmDo("acm_payment_reconcile_attempt", { p_attempt: a.id, p_reference: str(v.reference), p_amount: num(v.amount), p_settled_on: str(v.settledOn), p_evidence: str(v.evidence) })} /> : null}
          {["initiated", "paid", "uncertain"].includes(a.status) ? <ActionForm label="Failed / reversed / uncertain" disabledWhy={acct} fields={[{ key: "status", label: "What happened", type: "select", options: [["failed", "Failed"], ["reversed", "Reversed by the bank"], ["uncertain", "Uncertain (check the bank before anything else)"]] },
            { key: "reason", label: "Detail", type: "textarea", required: true }]} onRun={(v) => acmDo("acm_payment_fail", { p_attempt: a.id, p_status: v.status, p_reason: str(v.reason) })} /> : null}
        </span> }] : [])]} />
    </Box> : null}

    {(b.variations ?? []).length ? <Box title="Variations">
      <Grid rows={b.variations} cols={[{ label: "Code", render: (v) => v.code }, { label: "Type", render: (v) => `${v.type}${v.is_clawback ? " (clawback)" : ""}` }, { label: "Reason", render: (v) => v.reason },
        { label: "Change", render: (v) => aud(v.delta_total), className: "text-right" }, { label: "Status", render: (v) => <Pill map={VARIATION_STATUS} value={v.status} /> }]} />
    </Box> : null}

    <Box title="Revisions and approvals">
      <Grid rows={b.revisions} rowKey={(r) => r.id} cols={[{ label: "Revision", render: (r) => r.revision_no }, { label: "Payable", render: (r) => aud(r.payable_total), className: "text-right" },
        { label: "Lines", render: (r) => r.line_count }, { label: "Reason", render: (r) => r.reason ?? "" }, { label: "Made", render: (r) => `${day(r.created_at)} ${r.created_by_name ?? ""}` }]} />
      <Grid rows={b.approvals} empty="No agency decision yet." cols={[{ label: "When", render: (a) => day(a.at) }, { label: "Who", render: (a) => `${a.actor_name ?? ""} (${a.actor_role ?? ""})` },
        { label: "Revision", render: (a) => a.revision_no }, { label: "Decision", render: (a) => String(a.decision).replace(/_/g, " ") }, { label: "Comment", render: (a) => a.comment ?? "" }]} />
    </Box>
    {(b.threads ?? []).length ? <p className="text-sm">Threads: {(b.threads as Row[]).map((t) => `${t.ref} ${t.subject} (${t.status})`).join(" · ")}</p> : null}
    {!cb ? <p className="text-xs text-foreground-500">Eligibility: {Object.values(ELIGIBILITY).map((e) => e.label).join(" / ")}.</p> : null}
  </div>;
}
