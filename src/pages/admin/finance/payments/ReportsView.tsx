// PAYMENT-CHARTS reports (owner decision 10, 2026-12-09): the two daily Excel reports (Accountant: payments, allocations, credits, refunds,
// write-offs, fees, exceptions and the 05B-05F registers; Student Support: invoices issued) are emailed at 07:00 Melbourne to the
// recipients in Business Rules; an empty list sends nothing (warned here). Either report can be downloaded for any day.
// rule-policy: technical payment-charts-ui 2026-12-09 owner (PAYMENT-CHARTS): the reports screen; recipients and late fee values are edited on Business Rules only.
import { brandText } from "@/lib/brandText";
import { useState } from "react";
import { Link } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import { Button, Field, Select, TextInput } from "@/pages/admin/components/ui";
import { financeRpc } from "@/lib/financeAdmin";
import { day, downloadReportWorkbook, errorText, todayIso, useLoad, when, whyNot, yesterdayIso, type FinanceReport, type RoleState } from "./model";
import { ErrorBox, Section, WarnBox } from "./shared";

interface ReportSettings { accountant: string[]; support: string[]; warnings: string[]; recent: { day: string; kind: string; recipient: string; queuedAt: string; state: string | null }[] }
const KIND: Record<string, string> = { accountant: "Accountant daily report", support: "Student Support daily report (invoices issued)" };
const RULES = "/admin/business-rules";

export default function ReportsView({ roles }: { roles: RoleState }) {
  const settings = useLoad(() => financeRpc<ReportSettings>("finance_report_admin", "settings"), []);
  const [kind, setKind] = useState("accountant"); const [reportDay, setReportDay] = useState(yesterdayIso());
  const [busy, setBusy] = useState(false); const [error, setError] = useState(""); const [note, setNote] = useState("");
  const why = whyNot(roles, roles.accountant || roles.admin, "Accountant (or an Admin)");
  const download = async () => {
    setBusy(true); setError(""); setNote("");
    try {
      const r = await financeRpc<FinanceReport>("finance_report_admin", "report", { kind, day: reportDay });
      await downloadReportWorkbook({ ...r, kind });
      const rows = r.sheets.reduce((t, s) => t + s.rows.length, 0);
      setNote(`Downloaded ${KIND[kind]} for ${day(reportDay)}: ${r.sheets.length} sheet${r.sheets.length === 1 ? "" : "s"}, ${rows} row${rows === 1 ? "" : "s"}.`);
    } catch (e) { setError(errorText(e, "The report could not be made.")); } finally { setBusy(false); }
  };
  const s = settings.data;
  return <div className="space-y-4" data-testid="finance-reports">
    <p className="text-sm text-foreground-600">{brandText("Two Excel reports of the previous day (Melbourne) are emailed at 07:00 to the recipients set in Business Rules. Recipients, the late payment fee settings and the other finance values are Business Rules values: changes there are versioned and kept in the audit log.")}</p>
    <ErrorBox text={settings.error} />
    {s?.warnings.length ? <div className="space-y-2" data-testid="report-warnings">{s.warnings.map((w) => <WarnBox key={w}><b>Not sent:</b> {w} <Link to={RULES} className="font-semibold underline">Open Business Rules</Link></WarnBox>)}</div> : null}
    {!s ? (settings.error ? null : <LoadingState label="Loading the report settings" />) : <div className="grid gap-4 lg:grid-cols-2">
      {(["accountant", "support"] as const).map((k) => <Section key={k} title={KIND[k]} actions={<Link to={RULES} className="text-xs font-semibold text-primary-700 hover:underline">Change on Business Rules</Link>}>
        {s[k].length ? <ul className="space-y-0.5 text-sm">{s[k].map((e) => <li key={e} className="font-mono text-xs">{e}</li>)}</ul> : <p className="text-sm font-semibold text-red-700">No recipients: this report is not sent.</p>}
        <p className="text-xs text-foreground-500">Business Rules › Finance &amp; Payments › Daily finance report: {k === "accountant" ? "Accountant" : "Student Support"} recipients</p>
      </Section>)}
    </div>}
    <Section title="Download a report">
      <div className="flex flex-wrap items-end gap-3">
        <Field label="Report"><Select value={kind} onChange={(e) => setKind(e.target.value)} data-testid="report-kind">{Object.entries(KIND).map(([k, l]) => <option key={k} value={k}>{l}</option>)}</Select></Field>
        <Field label="Day"><TextInput type="date" max={todayIso()} value={reportDay} onChange={(e) => setReportDay(e.target.value)} data-testid="report-day" /></Field>
        <Button icon="ri-file-excel-2-line" disabled={busy || Boolean(why) || !reportDay} title={why ?? undefined} onClick={() => void download()} data-testid="report-download">{busy ? "Making the report…" : "Download .xlsx"}</Button>
      </div>
      <ErrorBox text={error} />
      {note ? <p role="status" className="text-sm text-emerald-800">{note}</p> : null}
    </Section>
    <Section title="Late payment fees and other settings">
      <p className="text-sm text-foreground-700">Late payment fees (on or off, the amount per warning stage, the most per overdue case), warning deadlines, refund deadlines, bad debt ageing flags and approval settings are set in <Link to={RULES} className="font-semibold text-primary-700 underline">Business Rules</Link> under Finance &amp; Payments.</p>
    </Section>
    {s?.recent.length ? <Section title="Recently sent"><ul className="space-y-0.5 text-sm">{s.recent.map((r) => <li key={`${r.day}:${r.kind}:${r.recipient}`}>
      {day(r.day)} · {r.kind === "accountant" ? "Accountant" : "Student Support"} · {r.recipient} · queued {when(r.queuedAt)}{r.state ? ` · ${r.state}` : ""}</li>)}</ul></Section> : null}
  </div>;
}
