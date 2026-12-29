// The CSV of a locked pay period, as a backup when Xero cannot be used, and the past exports (was the Xero export page; PAYROLL-ONE-PLACE 2026-12-29).
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; a period is exported or sent, never both, checked in the database; no configurable value.
import { useCallback, useEffect, useState } from "react";
import { ConfirmDialog } from "@/components/hr/HrDrawer";
import { ALERT, HEAD } from "@/components/hr/HrUi";
import { Button } from "@/pages/admin/components/ui";
import { downloadText, xeroExport, xeroExports, xeroReadiness, type XeroExport, type XeroReadiness } from "@/lib/hrmsApi";
import { fmtDateTime, fmtRange } from "@/lib/hrTime";
import { useDataChanged } from "@/lib/liveData";
import { showName } from "@/lib/personName";

const csvName = (x: XeroExport) => `xero-payroll-${x.period.scheduleName.toLowerCase().replace(/[^a-z0-9]+/g, "-")}-${x.period.startDate}-${x.period.endDate}.csv`;
const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");

export default function PayrollCsv({ periodId, onNotice }: { periodId: string; onNotice: (text: string) => void }) {
  const [r, setR] = useState<XeroReadiness | null>(null), [history, setHistory] = useState<XeroExport[]>([]), [error, setError] = useState(""), [busy, setBusy] = useState(false), [confirm, setConfirm] = useState(false);
  const load = useCallback(async () => { try { const [a, b] = await Promise.all([periodId ? xeroReadiness(periodId) : null, xeroExports() as Promise<XeroExport[]>]); setR(a); setHistory(b); } catch (e) { setError(messageOf(e)); } }, [periodId]);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  const p = r?.period, missing = (r?.employees ?? []).filter((e) => !e.approved || !e.xeroEmployeeId);
  const why = !p ? "" : p.status === "exported" ? "This period is finished." : p.status === "open" ? "Only a locked period can be exported." : r?.inXero ? "Part of this period is in Xero already. Send the rest to Xero, so nobody is paid twice." : !r?.employees.length ? "Nobody is on this pay schedule." : missing.length ? `Not ready: ${missing.map((e) => `${showName(e.name)} (${e.approved ? "no Xero employee" : "not approved"})`).join(", ")}.` : "";
  const run = async () => {
    setBusy(true); setError(""); setConfirm(false);
    try { const x = await xeroExport(periodId); downloadText(csvName(x), x.csv ?? ""); onNotice(`Exported ${x.lineCount} lines for ${x.employeeCount} employees. The period is now final.`); await load(); }
    catch (e) { setError(messageOf(e)); } finally { setBusy(false); }
  };
  const download = async (x: XeroExport) => { try { const full = await xeroExports(x.id) as XeroExport; downloadText(csvName(full), full.csv ?? ""); } catch (e) { setError(messageOf(e)); } };
  return <section data-testid="payroll-csv"><h3 className={HEAD}>CSV file, as a backup</h3>
    <p className="mt-0.5 text-sm text-foreground-600">Only when the hours cannot be sent to Xero. The period becomes final, so it cannot be sent as well.</p>
    {error ? <p role="alert" className={`mt-2 ${ALERT}`}>{error}</p> : null}
    {p ? <div className="mt-2 flex flex-wrap items-center justify-between gap-2" data-testid="xero-readiness"><p className="min-w-0 flex-1 basis-56 break-words text-sm">{p.scheduleName}, {fmtRange(p.startDate, p.endDate)}{why ? <span className="block text-foreground-600" data-testid="xero-checklist">{why}</span> : null}</p>
      <Button size="sm" variant="outline" disabled={busy || !!why} title={why || undefined} onClick={() => setConfirm(true)} data-testid="xero-export">Export CSV</Button></div> : null}
    {history.length ? <ul className="mt-2 divide-y divide-background-200 text-sm" data-testid="xero-history">{history.map((x) => <li key={x.id} className="flex flex-wrap items-center justify-between gap-2 py-2" data-testid={`xero-export-${x.id}`}>
      <span className="min-w-0 flex-1 basis-56">{x.period.scheduleName}: {fmtRange(x.period.startDate, x.period.endDate)} · {x.employeeCount} employees, {x.lineCount} lines · {fmtDateTime(x.exportedAt)}{x.exportedByName ? ` by ${x.exportedByName}` : ""}{x.via === "xero" ? ` · sent to Xero${x.tenantName ? ` (${x.tenantName})` : ""}` : ""}</span>
      <Button size="sm" variant="outline" onClick={() => void download(x)}>Download CSV</Button></li>)}</ul> : null}
    <ConfirmDialog tone="primary" open={confirm} title="Export CSV" message={p ? `Export ${p.scheduleName} ${fmtRange(p.startDate, p.endDate)}? The period becomes final: no further corrections, approvals or leave changes.` : ""} confirmLabel="Export" onCancel={() => setConfirm(false)} onConfirm={() => void run()} />
  </section>;
}
