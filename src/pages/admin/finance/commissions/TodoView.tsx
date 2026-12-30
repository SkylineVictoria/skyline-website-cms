// COMMISSION-RUNS (owner 2026-12-18, "Commissions: make it simple"): one inbox of everything on Commissions that needs a person, each item
// with its action: payment runs that are due, manual receipts to match with the bank, runs to send / rebuild / answer / pay / match, variations
// to send, new bank details to verify, Standard 4 holds and consultant moves to decide. Stripe receipts never need a person: they are listed
// apart as "Waiting for Stripe payout" and are matched by the payout. Runs and agencies open in a drawer over the inbox (?open=, ?agency=).
// rule-policy: technical commission-runs 2026-12-18 owner (COMMISSION-RUNS): display and actions; every rule is checked by the acm_* functions.
import { brandText } from "@/lib/brandText";
import type { ReactNode } from "react";
import { Link, useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { Button } from "@/pages/admin/components/ui";
import { acmDo, aud } from "@/lib/acm";
import { ActionForm, Box, ErrorBox, Grid, Note, day, str, useAcm } from "./kit";
import { needs, useRoles } from "./roles";
import { BatchPanel, DueRunsButton } from "./BatchesView";
import { AgencyPanel } from "./AgenciesView";
import { RegulatoryDecide } from "./ComplianceViews";

type Row = Record<string, any>;
interface Item { key: string; icon: string; title: string; detail?: ReactNode; who: string; action: ReactNode; testId?: string }

const studentLink = (id: unknown, name: unknown) => id
  ? <Link to={`/admin/students/${String(id)}`} className="text-primary-700 hover:underline">{String(name ?? "Student")}</Link> : <>{String(name ?? "—")}</>;

export default function TodoView() {
  const roles = useRoles();
  const [params, setParams] = useSearchParams();
  const open = params.get("open"); const agency = params.get("agency");
  const set = (k: string, v: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (v) n.set(k, v); else n.delete(k); return n; }, { replace: true });
  const reg = useAcm<Row>("acm_admin_registers");
  const due = useAcm<Row[]>("acm_runs_due");
  const runs = useAcm<Row[]>("acm_batches_list", { p_filters: {} });
  const q = useAcm<Row>("acm_admin_queues");
  const acct = needs(roles, "accountant");
  const openRun = (id: string, label = "Open the run") => <Button size="sm" variant="primary" onClick={() => set("open", id)} data-testid="acm-todo-open-run">{label}</Button>;

  const items: Item[] = [];
  for (const d of due.data ?? []) items.push({ key: `due:${d.agencyId}`, icon: "ri-calendar-check-line", who: "Accountant", testId: "acm-todo-due",
    title: `Payment run due: ${d.agencyName}`, detail: `${day(d.start)} – ${day(d.end)} · ${d.receipts} receipt${d.receipts === 1 ? "" : "s"}${d.variations ? " and approved variations" : ""}`,
    action: <ActionForm label="Create the run" variant="primary" disabledWhy={acct} onRun={() => acmDo("acm_run_create", { p_agency: d.agencyId, p_start: d.start, p_end: d.end })} /> });
  for (const r of reg.data?.reconcile ?? []) items.push({ key: `rec:${r.id}`, icon: "ri-bank-line", who: "Accountant", testId: "acm-todo-reconcile",
    title: `Match a ${r.method ? String(r.method).replace(/_/g, " ") : "manual"} receipt with the bank: ${aud(r.amount)}`,
    detail: <>{studentLink(r.studentId, r.student)} · {r.agency ?? "—"} · paid {day(r.paidAt)}{r.reference ? ` · ref ${r.reference}` : ""}{r.description ? ` · ${r.description}` : ""}</>,
    action: <ActionForm label="Reconcile" variant="primary" testId="acm-reconcile" disabledWhy={acct}
      fields={[{ key: "note", label: "Matched with (bank statement line or reference)", required: true }]} onRun={(v) => acmDo("acm_payment_reconcile", { p_payment: r.id, p_note: str(v.note) })} /> });
  for (const b of runs.data ?? []) {
    const k = `run:${b.id}`; const who = "Accountant";
    if (b.status === "draft") items.push(b.stale
      ? { key: k, icon: "ri-refresh-line", who, title: `Rebuild the run ${b.display_name}`, detail: `${b.agencyName} · changed since it was made`, action: openRun(b.id) }
      : { key: k, icon: "ri-send-plane-line", who, title: `Send the run ${b.display_name} to ${b.agencyName}`, detail: `${day(b.period_start)} – ${day(b.period_end)} · ${b.type === "CB" ? aud(b.totals?.payable) : "statement only"}`, action: openRun(b.id) });
    else if (b.status === "disputed") items.push({ key: k, icon: "ri-question-answer-line", who, title: `Answer ${b.agencyName}'s dispute on ${b.display_name}`, action: openRun(b.id) });
    else if (b.status === "locked" && b.type === "CB") {
      const st = b.onHold ? "on_hold" : b.payment_status;
      const t = st === "on_hold" ? "Review the hold on" : st === "ready" ? "Pay" : st === "invoice_received" || st === "invoice_mismatch" ? "Check the invoice for"
        : st === "initiated" ? "Mark as paid:" : st === "paid" || st === "needs_bank_confirmation" ? "Match the payment with the bank:" : st === "uncertain" ? "Check the bank for" : "";
      if (t) items.push({ key: k, icon: "ri-hand-coin-line", who, title: `${t} ${b.display_name}`, detail: `${b.agencyName} · ${aud(b.totals?.payable)}`, action: openRun(b.id) });
    }
  }
  for (const v of q.data?.variations ?? []) if (["proposed", "returned"].includes(v.status)) items.push({ key: `var:${v.id}`, icon: "ri-exchange-funds-line", who: "Accountant",
    title: `Send variation ${v.code} for approval`, detail: `${v.agencyName} · ${v.batch ?? ""} · change ${aud(v.delta_total)}${v.status === "returned" ? " · returned" : ""}`,
    action: <ActionForm label="Send for approval" variant="primary" disabledWhy={acct} onRun={() => acmDo("acm_variation_send", { p_id: v.id })} /> });
  for (const c of q.data?.bankChanges ?? []) items.push({ key: `bank:${c.id}`, icon: "ri-bank-card-line", who: "Accountant",
    title: `Verify new bank details: ${c.agencyName}`, detail: `${c.bankName ?? ""} ••••${c.last4 ?? ""} · asked by ${c.requestedBy ?? "—"} ${day(c.requestedAt)}`,
    action: <span className="flex flex-wrap gap-1"><ActionForm label="Verify" variant="primary" disabledWhy={acct}
      intro="Call the agency on a number already on file (not one given with the change) and confirm the account."
      fields={[{ key: "decision", label: "Decision", type: "select", options: [["verified", "Verified"], ["rejected", "Rejected"]] }, { key: "evidence", label: "How it was confirmed (call-back, who, when)", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_bank_verify", { p_id: c.id, p_decision: v.decision, p_evidence: str(v.evidence) })} />
      <Button size="sm" variant="ghost" onClick={() => set("agency", c.agencyId)}>Open the agency</Button></span> });
  for (const h of q.data?.regulatory ?? []) items.push({ key: `reg:${h.enrolmentId}`, icon: "ri-scales-line", who: "RTO Manager or CEO",
    title: `Standard 4: decide the commission ${h.outcome === "prohibited" ? "restriction" : "hold"} for ${h.student}`, detail: `${h.course ?? ""} · ${aud(h.heldAmount)} held · ${h.reason ?? ""}`,
    action: <RegulatoryDecide enrolmentId={h.enrolmentId} rules={q.data?.rules} disabledWhy={needs(roles, "rto_manager", "ceo")} /> });
  for (const r of q.data?.reassignments ?? []) if (r.status === "pending") items.push({ key: `rea:${r.id}`, icon: "ri-user-shared-line", who: r.kind === "within_agency" ? brandText("SLIT admin") : "RTO Manager, then CEO",
    title: `Consultant / agency move to decide: ${r.application?.student ?? ""}`, detail: `${r.fromAgency ?? ""}${r.toAgency && r.toAgency !== r.fromAgency ? ` → ${r.toAgency}` : ""} · ${r.reason ?? ""}`,
    action: r.kind === "within_agency" ? <ActionForm label="Approve" variant="primary" disabledWhy={needs(roles, "admin")} fields={[{ key: "comment", label: "Comment" }]}
      onRun={(v) => acmDo("acm_reassignment_decide", { p_id: r.id, p_decision: "approve", p_comment: str(v.comment) })} />
      : <Link to="/admin/finance/payments?view=approvals" className="text-sm font-medium text-primary-700 underline">In Approvals</Link> });

  const loading = !reg.data || !due.data || !runs.data || !q.data;
  const waiting = (reg.data?.stripeWaiting ?? []) as Row[];
  return <div className="space-y-4" data-testid="acm-todo">
    <ErrorBox text={reg.error || due.error || runs.error || q.error} />
    <Box title={loading ? "To do" : `To do (${items.length})`} testId="acm-todo-list" actions={<DueRunsButton />}>
      {loading ? <p className="text-sm text-foreground-500">Loading…</p> : !items.length ? <p className="text-sm text-foreground-500" data-testid="acm-todo-empty">Nothing needs you on Commissions right now.</p>
        : <ul className="divide-y divide-background-200">{items.map((it) => <li key={it.key} className="flex flex-wrap items-start gap-3 py-3" data-testid={it.testId ?? "acm-todo-item"}>
          <i className={`${it.icon} mt-0.5 text-lg text-primary-600`} aria-hidden="true" />
          <div className="min-w-0 flex-1"><p className="text-sm font-semibold text-foreground-900">{it.title}</p>
            {it.detail ? <p className="text-xs text-foreground-600">{it.detail}</p> : null}<p className="text-xs text-foreground-500">For: {it.who}</p></div>
          <div className="shrink-0">{it.action}</div></li>)}</ul>}
    </Box>
    <Box title={`Waiting for Stripe payout (${waiting.length})`} testId="acm-stripe-waiting">
      <Note>Card payments made through Stripe need nobody: each is matched with the bank automatically when Stripe pays it out (checked every day), and only then can it earn commission.</Note>
      <Grid rows={reg.data ? waiting : null} empty="No Stripe payment is waiting for its payout." cols={[
        { label: "Paid", render: (r) => day(r.paidAt) }, { label: "Student", render: (r) => studentLink(r.studentId, r.student) }, { label: "Agency", render: (r) => r.agency ?? "—" },
        { label: "What", render: (r) => r.description ?? "" }, { label: "Amount", render: (r) => aud(r.amount), className: "text-right" },
        { label: "Status", render: (r) => <span className="text-xs text-foreground-600">Waiting for Stripe payout{r.feeKnown ? "" : " (fee not read yet)"}</span> }]} />
    </Box>
    {open ? <Drawer title="Payment run" onClose={() => set("open", null)} testId="acm-batch-drawer"><BatchPanel id={open} side="staff" /></Drawer> : null}
    {agency ? <Drawer title="Agency" onClose={() => set("agency", null)} testId="acm-agency-drawer"><AgencyPanel id={agency} /></Drawer> : null}
  </div>;
}
