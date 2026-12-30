// ACM-006 (client 2026-12-10): reports R01-R27 for the caller's scope (agency users get their own agency only, a consultant only their own
// rows, financial reports only for the agency's administrator and accountant). Running a report makes a locked, fingerprinted snapshot:
// the PDF, Excel and CSV are all made from that same snapshot. Saved templates; scheduled internal reports (SLIT roles only).
// rule-policy: technical acm-ui 2026-12-10 client (ACM-006): display and forms; scope is enforced by acm_report_build.
import { brandText } from "@/lib/brandText";
import { useState } from "react";
import { useSearchParams } from "react-router-dom";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { acm, acmDo, downloadCsv, downloadPdf, downloadXlsx, say, type AcmReport, type CatalogEntry } from "@/lib/acm";
import { ActionForm, Box, ErrorBox, Grid, day, errText, str, useAcm } from "./kit";
import { needs, useRoles } from "./roles";

type Row = Record<string, any>;  
const AUDIENCE: Record<string, string> = { internal: brandText("SLIT only"), agency_financial: brandText("SLIT + agency administrator / accountant"), agency_all: brandText("SLIT + all agency users (own rows)") };

export default function ReportsView({ side }: { side: "staff" | "agency" }) {
  const roles = useRoles();
  const catalog = useAcm<{ reports?: CatalogEntry[] }>("acm_report_catalog_list");
  const regs = useAcm<Row>(side === "staff" ? "acm_admin_registers" : null);
  const own = useAcm<Row[]>(side === "agency" ? "acm_portal_templates" : null);
  const agencies = useAcm<Row[]>(side === "staff" ? "acm_admin_agencies" : null);
  const templates: Row[] = side === "staff" ? regs.data?.templates ?? [] : own.data ?? [];
  // ACM-UI-CLEANUP (owner 2026-12-11): a tile elsewhere opens a report already chosen and filtered (?report=R05&agency=<id>&from=YYYY-MM-DD);
  // Run stays a deliberate click because it stores a locked, logged snapshot.
  const [params] = useSearchParams();
  const [code, setCode] = useState(() => params.get("report") ?? "");
  const [filters, setFilters] = useState<Record<string, string>>(() => Object.fromEntries([["agencyId", params.get("agency") ?? ""], ["from", params.get("from") ?? ""]].filter(([, v]) => v)));
  const [snap, setSnap] = useState<AcmReport | null>(null); const [busy, setBusy] = useState(false); const [error, setError] = useState("");
  const list = catalog.data?.reports ?? []; // the function returns { reports, templates, schedules }
  const run = async (c = code, f = filters) => {
    setBusy(true); setError(""); setSnap(null);
    try {
      const clean = Object.fromEntries(Object.entries(f).filter(([, v]) => v !== ""));
      const r = await acm<AcmReport>("acm_report_snapshot", { p_code: c, p_filters: clean });
      if (r.error) setError(r.error); else setSnap(r);
    } catch (e) { setError(errText(e)); } finally { setBusy(false); }
  };
  const set = (k: string, v: string) => setFilters((o) => ({ ...o, [k]: v }));
  const download = (fn: (r: AcmReport) => unknown) => { if (snap) void Promise.resolve(fn(snap)).catch((e) => setError(errText(e))); };
  return <div className="space-y-4" data-testid="acm-reports">
    <Box title="Run a report">
      <div className="grid gap-3 sm:grid-cols-3">
        <Field label="Report"><Select value={code} onChange={(e) => { setCode(e.target.value); setSnap(null); }} data-testid="acm-report-code">
          <option value="">Choose a report</option>{list.map((c) => <option key={c.code} value={c.code}>{c.code} {c.title}</option>)}</Select></Field>
        {side === "staff" ? <Field label="Agency"><Select value={filters.agencyId ?? ""} onChange={(e) => set("agencyId", e.target.value)}><option value="">All agencies</option>
          {(agencies.data ?? []).filter((a) => !a.isDirect).map((a) => <option key={a.id} value={a.id}>{a.name}</option>)}</Select></Field> : null}
        <Field label="From"><TextInput type="date" value={filters.from ?? ""} onChange={(e) => set("from", e.target.value)} /></Field>
        <Field label="To"><TextInput type="date" value={filters.to ?? ""} onChange={(e) => set("to", e.target.value)} /></Field>
      </div>
      {code ? <p className="text-xs text-foreground-500">{list.find((c) => c.code === code)?.description} · {AUDIENCE[list.find((c) => c.code === code)?.audience ?? ""] ?? ""}</p> : null}
      <div className="flex flex-wrap gap-2"><Button disabled={!code || busy} onClick={() => void run()} data-testid="acm-report-run">{busy ? "Running…" : "Run (makes a snapshot)"}</Button>
        {code ? <ActionForm label="Save as a template" testId="acm-template-save" fields={[{ key: "name", label: "Template name", required: true }, ...(side === "staff" ? [{ key: "shared", label: brandText("Share with other SLIT finance users"), type: "checkbox" as const }] : [])]}
          onRun={(v) => acmDo("acm_report_template_save", { p_data: { name: str(v.name), code, filters: Object.fromEntries(Object.entries(filters).filter(([, x]) => x !== "")), shared: Boolean(v.shared) } })} /> : null}</div>
      <ErrorBox text={error || catalog.error} />
    </Box>
    {snap ? <Box title={`${snap.code} ${snap.title}`} testId="acm-report-result" actions={<span className="flex flex-wrap gap-2">
      <Button size="sm" variant="outline" icon="ri-file-pdf-line" onClick={() => download(downloadPdf)}>PDF</Button>
      <Button size="sm" variant="outline" icon="ri-file-excel-2-line" onClick={() => download(downloadXlsx)}>Excel</Button>
      <Button size="sm" variant="outline" icon="ri-file-text-line" onClick={() => download(downloadCsv)} data-testid="acm-report-csv">CSV</Button></span>}>
      <p className="text-xs text-foreground-500" data-testid="acm-report-sha">Snapshot {day(snap.createdAt)} · {snap.rows.length} rows · SHA-256 {snap.sha256}</p>
      <div className="max-h-[480px] overflow-auto rounded border border-background-300"><table className="w-full text-left text-xs">
        <thead className="sticky top-0 bg-background-100"><tr>{snap.columns.map((c) => <th key={c} className="px-2 py-1">{c}</th>)}</tr></thead>
        <tbody>{snap.rows.slice(0, 500).map((r, i) => <tr key={i} className="border-t border-background-200">{r.map((v, j) => <td key={j} className="px-2 py-1">{v == null ? "" : String(v)}</td>)}</tr>)}</tbody></table></div>
      {snap.rows.length > 500 ? <p className="text-xs text-foreground-500">Showing 500 of {snap.rows.length} rows; the downloads have them all.</p> : null}
    </Box> : null}
    <Box title="Saved templates" testId="acm-templates">
      <Grid rows={templates} empty="No saved templates." cols={[{ label: "Name", render: (t) => t.name }, { label: "Report", render: (t) => t.code }, { label: "Owner", render: (t) => `${t.owner_name ?? ""}${t.shared ? " (shared)" : ""}` },
        { label: "", render: (t) => <span className="flex flex-wrap gap-1" onClick={(e) => e.stopPropagation()}>
          <Button size="sm" variant="outline" onClick={() => { setCode(t.code); setFilters(t.filters ?? {}); void run(t.code, t.filters ?? {}); }}>Run</Button>
          {side === "staff" ? <ActionForm label="Schedule" disabledWhy={needs(roles, "accountant", "rto_manager", "ceo", "admin")} intro={brandText("Scheduled reports go to SLIT roles only (never to agencies).")}
            fields={[{ key: "frequency", label: "Every", type: "select", options: [["daily", "Day"], ["weekly", "Week"], ["monthly", "Month"]] },
              { key: "recipientRole", label: "To", type: "select", options: [["accountant", "Accountant"], ["rto_manager", "RTO Manager"], ["ceo", "CEO"], ["admin", "Admin"]] }, { key: "firstRun", label: "First run", type: "date", required: true }]}
            onRun={(v) => acmDo("acm_report_schedule_save", { p_data: { templateId: t.id, frequency: v.frequency, recipientRole: v.recipientRole, firstRun: str(v.firstRun) } })} /> : null}
          <ActionForm label="Archive" onRun={() => acmDo("acm_report_template_save", { p_data: { code: t.code, archiveId: t.id } })} />
        </span> }]} />
    </Box>
    {side === "staff" ? <Box title="Scheduled internal reports">
      <Grid rows={regs.data?.schedules} empty="No schedules." cols={[{ label: "Template", render: (s) => s.template }, { label: "Every", render: (s) => say(s.frequency) }, { label: "To", render: (s) => say(s.recipient_role) },
        { label: "Next run", render: (s) => day(s.next_run_on) }, { label: "Last run", render: (s) => day(s.last_run_at) }, { label: "Active", render: (s) => (s.active ? "Yes" : "No") },
        { label: "", render: (s) => <span onClick={(e) => e.stopPropagation()}><ActionForm label={s.active ? "Stop" : "Restart"} onRun={() => acmDo("acm_report_schedule_save", { p_data: { id: s.id, active: !s.active } })} /></span> }]} />
      <p className="text-xs text-foreground-500">The Accountant's daily finance report also carries the commission worksheets (Finance › Payments › Reports).</p>
    </Box> : null}
  </div>;
}
