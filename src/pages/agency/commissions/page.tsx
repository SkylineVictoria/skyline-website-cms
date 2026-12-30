// ACM-FR-08 / ACM-004 (client 2026-12-10): the agency portal's Commissions page. Agency-wide for the administrator and the agency accountant
// (batches to review, approve or dispute, invoices, variations, bank details, negative balance), consultant view for agents (their own
// dashboard and reports, the library and announcements; never batches or payments). Everything is filtered on the server by agency and role
// (acm_portal_home); SLIT controls the five visibility switches. The batch opens in a drawer over the page (?open=<batch id>).
// rule-policy: technical acm-portal 2026-12-10 client (ACM-008): display and forms; every rule is checked by the acm_* functions.
import { brandText } from "@/lib/brandText";
import { useSearchParams } from "react-router-dom";
import Drawer from "@/components/ui/Drawer";
import { SectionTabs } from "@/pages/admin/components/ui";
import MfaStepUp from "@/components/MfaStepUp";
import { AGENCY_ROLE, AGREEMENT_STATUS, THREAD_TOPICS, VARIATION_STATUS, acmDo, aud, openAcmDocument, say } from "@/lib/acm";
import { ActionForm, Box, ErrorBox, Grid, Note, Pill, Tiles, day, str, useAcm } from "@/pages/admin/finance/commissions/kit";
import { BatchPanel, BatchTable } from "@/pages/admin/finance/commissions/BatchesView";
import ReportsView from "@/pages/admin/finance/commissions/ReportsView";

type Row = Record<string, any>;  
const BANK = { pending: { label: brandText("Waiting for SLIT to verify"), tone: "warn" }, verified: { label: "Verified (used for payments)", tone: "success" }, rejected: { label: "Rejected", tone: "secondary" },
  superseded: { label: "Replaced", tone: "muted" } } as const;

export default function AgencyCommissionsPage() {
  const [params, setParams] = useSearchParams();
  const home = useAcm<Row>("acm_portal_home");
  const h = home.data;
  const financial = Boolean(h?.financial);
  const views = [{ id: "overview", label: "Overview", icon: "ri-dashboard-3-line" },
    ...(financial ? [{ id: "batches", label: "Batches", icon: "ri-stack-line" }, { id: "variations", label: "Variations", icon: "ri-exchange-funds-line" },
      { id: "balance", label: "Negative balance", icon: "ri-scales-3-line" }, { id: "bank", label: "Bank details", icon: "ri-bank-line" }] : []),
    { id: "reports", label: "Reports", icon: "ri-file-chart-line" }, { id: "library", label: "Library", icon: "ri-book-2-line" },
    { id: "announcements", label: "Announcements", icon: "ri-megaphone-line" }, ...(financial ? [{ id: "threads", label: brandText("Ask SLIT"), icon: "ri-chat-3-line" }] : [])];
  const view = views.find((v) => v.id === params.get("view"))?.id ?? "overview";
  const open = params.get("open");
  const setOpen = (id: string | null) => setParams((p) => { const n = new URLSearchParams(p); if (id) n.set("open", id); else n.delete("open"); return n; }, { replace: true });
  if (!h) return <div className="p-4"><ErrorBox text={home.error} />{home.error ? null : <p className="text-sm">Loading…</p>}</div>;
  const d = h.dashboard ?? {};
  return <div className="space-y-4" data-testid="agency-commissions">
    <div>
      <h1 className="text-xl font-semibold text-foreground-900">{financial ? "Commissions" : "Agency hub"}</h1>
      <p className="text-sm text-foreground-600">{h.agencyName} · {AGENCY_ROLE[h.role] ?? say(h.role)}{h.agreement ? <> · agreement v{h.agreement.version} <Pill map={AGREEMENT_STATUS} value={h.agreement.status} /> until {day(h.agreement.endDate)}</> : null}</p>
    </div>
    {h.blockedReason ? <Note tone="warn"><b>New applications are paused:</b> {h.blockedReason} Commission already earned is still settled.</Note> : null}
    {financial && h.mfaRequired && h.aal !== "aal2" ? <MfaStepUp /> : null}
    <SectionTabs active={view} tabs={views} onChange={(id) => setParams(() => { const n = new URLSearchParams(); if (id !== "overview") n.set("view", id); return n; }, { replace: true })} />

    {view === "overview" ? financial ? <Tiles items={[["Waiting for your approval", d.awaitingApproval ?? 0], ["Locked, not yet paid", aud(d.payable)], ["Paid so far", aud(d.paid)],
      ["Invoices needed", d.invoicesNeeded ?? 0], ["Variations to review", d.variations ?? 0], ["Negative balance", aud(d.negativeBalance)]]} />
      : <Tiles items={[["Your applications", Object.values((d.applications ?? {}) as Record<string, number>).reduce((a, b) => a + b, 0)], ["Behind the service target", d.delayed ?? 0],
        ["Agreement", AGREEMENT_STATUS[d.agreement]?.label ?? (d.agreement ? say(d.agreement) : "—")]]} /> : null}
    {view === "overview" && h.role === "agency_admin" && d.applications ? <p className="text-xs text-foreground-600">Applications by stage: {Object.entries(d.applications as Record<string, number>).map(([k, v]) => `${say(k)} ${v}`).join(" · ") || "none"}</p> : null}

    {view === "batches" ? <div className="space-y-2">
      <Note>{brandText("SLIT sends each cycle's batches for your approval. Check every line, then approve (this locks the batch for payment) or dispute a line. A non-commissionable (NCB) statement lists receipts that earn no commission, with the reason.")}</Note>
      <BatchTable rows={h.batches} onOpen={(r) => setOpen(r.id)} />
    </div> : null}

    {view === "variations" ? <Box title="Changes to locked commission">
      <Grid testId="agency-variations" rows={h.variations} empty="No variations." cols={[{ label: "Code", render: (v) => <b>{v.code}</b> }, { label: "Batch", render: (v) => v.batch }, { label: "Type", render: (v) => say(v.type) },
        { label: "Reason", render: (v) => v.reason }, { label: "Before", render: (v) => aud(v.originalNet), className: "text-right" }, { label: "After", render: (v) => aud(v.revisedNet), className: "text-right" },
        { label: "Change incl. GST", render: (v) => aud(v.deltaTotal), className: "text-right" }, { label: "Status", render: (v) => <Pill map={VARIATION_STATUS} value={v.status} /> },
        { label: "", render: (v) => v.status === "submitted" ? <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
          <ActionForm label="Approve" variant="primary" testId="agency-variation-approve" fields={[{ key: "comment", label: "Comment" }]} onRun={(x) => acmDo("acm_variation_agency_decide", { p_id: v.id, p_decision: "approve", p_comment: str(x.comment) })} />
          <ActionForm label="Dispute" fields={[{ key: "comment", label: "Why", type: "textarea", required: true }]} onRun={(x) => acmDo("acm_variation_agency_decide", { p_id: v.id, p_decision: "dispute", p_comment: str(x.comment) })} />
        </span> : null }]} />
    </Box> : null}

    {view === "balance" ? <Box title="Negative balance">
      <p className="text-2xl font-semibold" data-testid="agency-negative-balance">{aud(h.negativeBalance)}</p>
      <p className="text-sm text-foreground-600">{brandText("Commission recovered after refunds. Depending on your agreement it is deducted from your next batches or repaid by bank transfer to SLIT; SLIT will tell you which. Locked batches never change.")}</p>
    </Box> : null}

    {view === "bank" ? <Box title="Bank details" actions={h.role === "agency_admin" ? <ActionForm label="Change bank details" variant="primary" testId="agency-bank-request"
      intro={brandText("SLIT verifies every change independently (a call to a number already on file) before any payment is made to the new account. Payments are in AUD.")}
      fields={[{ key: "holder", label: "Account name", required: true }, { key: "bankName", label: "Bank" }, { key: "bsb", label: "BSB (Australian account)" }, { key: "accountNumber", label: "Account number" },
        { key: "country", label: "Bank country", initial: "AU" }, { key: "swift", label: "SWIFT / BIC (overseas account)" }, { key: "iban", label: "IBAN (overseas account)" }]}
      onRun={(v) => acmDo("acm_bank_request", { p_agency: h.agencyId, p_data: { holder: str(v.holder), bankName: str(v.bankName), bsb: str(v.bsb), accountNumber: str(v.accountNumber), country: str(v.country), swift: str(v.swift), iban: str(v.iban), currency: "AUD" } })} />
      : <span className="text-xs text-foreground-500">Only the agency administrator changes bank details.</span>}>
      <Grid testId="agency-bank" rows={h.bank} empty="No bank details yet." cols={[{ label: "Version", render: (b) => `v${b.version}` }, { label: "Account", render: (b) => `${b.bankName ?? ""} ••••${b.last4 ?? ""}` },
        { label: "Country", render: (b) => `${b.country ?? ""} ${b.currency ?? ""}` }, { label: "Sent", render: (b) => day(b.requestedAt) }, { label: "Status", render: (b) => <Pill map={BANK} value={b.status} /> }]} />
    </Box> : null}

    {view === "reports" ? <ReportsView side="agency" /> : null}

    {view === "library" ? <Box title={brandText("Documents from SLIT")}>
      <Grid rows={h.library} empty="Nothing published yet." cols={[{ label: "Title", render: (x) => <button type="button" className="text-left text-primary-700 underline" onClick={() => void openAcmDocument(x.path)}>{x.title}</button> },
        { label: "Category", render: (x) => say(x.category) }, { label: "Version", render: (x) => x.version ?? "" }, { label: "Published", render: (x) => day(x.publishedAt) }, { label: "About", render: (x) => x.description ?? "" }]} />
    </Box> : null}

    {view === "announcements" ? <div className="space-y-3">{(h.announcements ?? []).length ? (h.announcements as Row[]).map((a) => <Box key={a.id} title={a.title}>
      <p className="whitespace-pre-line text-sm">{a.body}</p><p className="text-xs text-foreground-500">{day(a.publishAt)}</p>
      {a.requiresAck ? a.acknowledged ? <p className="text-xs text-emerald-700">You acknowledged this.</p> : <ActionForm label="I have read this" onRun={() => acmDo("acm_announcement_ack", { p_id: a.id })} /> : null}
    </Box>) : <p className="text-sm text-foreground-600">No announcements.</p>}</div> : null}

    {view === "threads" ? <Box title={brandText("Ask SLIT about commission")} actions={<ActionForm label="New question" variant="primary" testId="agency-thread-new" fields={[
      { key: "topic", label: "About", type: "select", options: Object.entries(THREAD_TOPICS) }, { key: "batch", label: "Batch", type: "select", options: [["", "None"], ...((h.batches ?? []) as Row[]).map((b) => [b.id, b.display_name] as [string, string])] },
      { key: "subject", label: "Subject", required: true }, { key: "body", label: "Message", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_thread_create", { p_agency: h.agencyId, p_topic: v.topic, p_subject: str(v.subject), p_body: str(v.body), p_batch: str(v.batch) })}
      done={() => <span className="text-xs text-emerald-700">Sent. Replies are in Support tickets.</span>} />}>
      <p className="text-sm text-foreground-600">{brandText("Questions are support tickets in the Commissions category; you and SLIT's finance team see them. Open Support tickets to follow the replies.")}</p>
    </Box> : null}

    {open ? <Drawer title="Commission batch" onClose={() => setOpen(null)} testId="agency-batch-drawer"><BatchPanel id={open} side="agency" /></Drawer> : null}
  </div>;
}
