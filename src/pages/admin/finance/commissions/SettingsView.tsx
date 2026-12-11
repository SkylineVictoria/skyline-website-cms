// ACM-005/007 (client 2026-12-10, Q3): the system switches (CEO; RCTI, banking API and Stripe payout OFF, manual transfer ON; a switch does
// not establish legal or provider eligibility), and the agency portal's document library and announcements.
// rule-policy: technical acm-ui 2026-12-10 client (ACM): display and forms; every rule is checked by the acm_* functions.
import { acmDo, openAcmDocument, uploadAcmDocument, say } from "@/lib/acm";
import { ActionForm, Box, Details, ErrorBox, Grid, Note, day, str, useAcm } from "./kit";
import { needs, useRoles } from "./roles";

type Row = Record<string, any>;  
const AUDIENCE: [string, string][] = [["all", "Every agency user"], ["agency_admin", "Agency administrators"], ["financial", "Agency administrators and accountants"], ["consultant", "Consultants"]];

export default function SettingsView() {
  const roles = useRoles();
  const q = useAcm<Row>("acm_admin_queues");
  const regs = useAcm<Row>("acm_admin_registers");
  const agencies = useAcm<Row[]>("acm_admin_agencies");
  const s = q.data?.settings ?? {};
  const agencyOptions: [string, string][] = [["", "All agencies"], ...(agencies.data ?? []).filter((a) => !a.isDirect).map((a) => [a.id, a.name] as [string, string])];
  return <div className="space-y-4">
    <ErrorBox text={q.error || regs.error} />
    <Box title="System switches (CEO)" testId="acm-settings" actions={<ActionForm label="Change" testId="acm-settings-edit" disabledWhy={needs(roles, "ceo")}
      intro="Switching RCTI on needs the accountant's evidence that RCTI agreements are in place. Banking API and Stripe payout are not connected: turning them on does not pay anyone."
      fields={[{ key: "manualEnabled", label: "Manual bank transfer", type: "checkbox", initial: s.manual_enabled !== false }, { key: "rctiEnabled", label: "RCTI allowed (per agency, CEO)", type: "checkbox", initial: Boolean(s.rcti_enabled) },
        { key: "rctiEvidence", label: "RCTI evidence" }, { key: "bankApiEnabled", label: "Banking API (not connected)", type: "checkbox", initial: Boolean(s.bank_api_enabled) },
        { key: "stripePayoutEnabled", label: "Stripe payout (not connected)", type: "checkbox", initial: Boolean(s.stripe_payout_enabled) }, { key: "reason", label: "Reason", type: "textarea", required: true }]}
      onRun={(v) => acmDo("acm_settings_save", { p_data: { manualEnabled: Boolean(v.manualEnabled), rctiEnabled: Boolean(v.rctiEnabled), rctiEvidence: str(v.rctiEvidence), bankApiEnabled: Boolean(v.bankApiEnabled),
        stripePayoutEnabled: Boolean(v.stripePayoutEnabled), reason: str(v.reason) } })} />}>
      <Details items={[["Manual bank transfer", s.manual_enabled ? "On" : "Off"], ["RCTI", s.rcti_enabled ? `On (${s.rcti_verified_by_name ?? ""})` : "Off (agency invoices)"], ["Banking API", s.bank_api_enabled ? "On (not connected)" : "Off"],
        ["Stripe payout", s.stripe_payout_enabled ? "On (not connected)" : "Off"], ["Automatic payment", "Never"], ["Last change", `${s.set_by_name ?? ""} ${day(s.set_at)}${s.reason ? ` · ${s.reason}` : ""}`]]} />
      <Note>Two-step sign-in for financial actions is the Business Rule “Commissions: two-step sign-in for financial actions” (off while testing). Reminder and service-target days are Business Rules too.</Note>
    </Box>
    <Box title="Agency portal library" testId="acm-library" actions={<ActionForm label="Publish a document" disabledWhy={needs(roles, "admin", "rto_manager", "ceo", "accountant")} fields={[
      { key: "title", label: "Title", required: true }, { key: "category", label: "Category", type: "select", options: [["agreement", "Agreement"], ["policy", "Policy"], ["marketing", "Marketing"], ["training", "Training"], ["compliance", "Compliance"], ["finance", "Finance"], ["other", "Other"]] },
      { key: "audience", label: "For", type: "select", options: AUDIENCE }, { key: "agencyId", label: "Agency", type: "select", options: agencyOptions }, { key: "version", label: "Version" },
      { key: "description", label: "Description", type: "textarea" }, { key: "file", label: "File (PDF, JPG or PNG)", type: "file", required: true }]}
      onRun={async (v) => { const path = await uploadAcmDocument("library", "library", v.file as File);
        return acmDo("acm_library_save", { p_data: { title: str(v.title), category: v.category, audience: v.audience, agencyId: str(v.agencyId), version: str(v.version), description: str(v.description), documentPath: path } }); }} />}>
      <Grid rows={regs.data?.library} empty="Nothing published." cols={[{ label: "Title", render: (d) => <button type="button" className="text-left text-primary-700 underline" onClick={() => void openAcmDocument(d.document_path)}>{d.title}</button> },
        { label: "Category", render: (d) => say(d.category) }, { label: "For", render: (d) => `${AUDIENCE.find(([k]) => k === d.audience)?.[1] ?? say(d.audience)}${d.agencyName ? ` · ${d.agencyName}` : ""}` },
        { label: "Version", render: (d) => d.version ?? "" }, { label: "Published", render: (d) => day(d.published_at) }, { label: "Status", render: (d) => (d.archived_at ? `Archived ${day(d.archived_at)}` : "Published") },
        { label: "", render: (d) => !d.archived_at ? <span onClick={(e) => e.stopPropagation()}><ActionForm label="Archive" disabledWhy={needs(roles, "admin", "rto_manager", "ceo", "accountant")} onRun={() => acmDo("acm_library_save", { p_data: { archiveId: d.id } })} /></span> : null }]} />
    </Box>
    <Box title="Announcements to agencies" testId="acm-announcements" actions={<ActionForm label="New announcement" disabledWhy={needs(roles, "admin", "rto_manager", "ceo")} fields={[
      { key: "title", label: "Title", required: true }, { key: "body", label: "Message", type: "textarea", required: true }, { key: "audience", label: "For", type: "select", options: AUDIENCE },
      { key: "agencyId", label: "Agency", type: "select", options: agencyOptions }, { key: "publishAt", label: "Publish on", type: "date" }, { key: "expiresAt", label: "Until", type: "date" },
      { key: "requiresAck", label: "Ask readers to acknowledge it", type: "checkbox" }]}
      onRun={(v) => acmDo("acm_announcement_save", { p_data: { title: str(v.title), body: str(v.body), audience: v.audience, agencyId: str(v.agencyId), publishAt: str(v.publishAt), expiresAt: str(v.expiresAt), requiresAck: Boolean(v.requiresAck) } })} />}>
      <Grid rows={regs.data?.announcements} empty="No announcements." cols={[{ label: "Title", render: (a) => a.title }, { label: "For", render: (a) => `${a.audience}${a.agencyName ? ` · ${a.agencyName}` : ""}` },
        { label: "Published", render: (a) => day(a.publish_at) }, { label: "Until", render: (a) => day(a.expires_at) }, { label: "Acknowledged", render: (a) => (a.requires_ack ? a.acks : "—") }]} />
    </Box>
  </div>;
}
