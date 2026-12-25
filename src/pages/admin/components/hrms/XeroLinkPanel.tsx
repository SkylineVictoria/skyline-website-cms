import { useDataChanged } from "@/lib/liveData";
import { Saved } from "@/components/hr/HrUi";
import { useCallback, useEffect, useState } from "react";
import { Link } from "react-router-dom";
import LoadingState from "@/components/ui/LoadingState";
import { Button } from "@/pages/admin/components/ui";
import { xeroCall, xeroHours, xeroLinkState, xeroMap, xeroSettingsSave, type XeroHours, type XeroLinkState } from "@/lib/hrmsApi";
import { showName } from "@/lib/personName";
import DatePicker from "@/components/ui/DatePicker";
import SearchableSelect from "@/components/ui/SearchableSelect";

const PILL = "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-xs font-semibold";
const SELECT = "mt-1 block w-full rounded-md border border-background-300 bg-background-50 px-3 py-2 text-sm font-normal";
const day = (s: string | null) => (s ? new Date(`${s.slice(0, 10)}T00:00:00`).toLocaleDateString("en-AU", { day: "numeric", month: "short", year: "numeric" }) : "—");
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, "0")}-${String(d.getDate()).padStart(2, "0")}`;

/** Staff > Xero Export, top: the Xero Payroll AU link (owner 2026-12-06). Hours come from hr_xero_hours, whose source is not decided yet. */
export default function XeroLinkPanel() {
  const [s, setS] = useState<XeroLinkState | null>(null);
  const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [busy, setBusy] = useState("");
  const t = new Date();
  const [from, setFrom] = useState(iso(new Date(t.getFullYear(), t.getMonth(), t.getDate() - 13)));
  const [to, setTo] = useState(iso(t));
  const [hours, setHours] = useState<XeroHours | null>(null);
  const load = useCallback(async () => { try { setError(""); setS(await xeroLinkState()); } catch (e) { setError(e instanceof Error ? e.message : "The Xero link could not be loaded."); } }, []);
  useEffect(() => { void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes
  useEffect(() => { if (from && to && to >= from) xeroHours(from, to).then(setHours, () => setHours(null)); }, [from, to]);

  const act = async (key: string, fn: () => Promise<void>) => { setBusy(key); setError(""); setNotice(""); try { await fn(); } catch (e) { setError(e instanceof Error ? e.message : "Something went wrong."); } finally { setBusy(""); } };
  const sync = () => act("sync", async () => { const r = await xeroCall<{ tenantName: string; employees: number; matchedByEmail: number }>({ action: "sync" });
    setNotice(`Read from Xero (${r.tenantName}): ${r.employees} employees${r.matchedByEmail ? `, ${r.matchedByEmail} matched by e-mail` : ""}.`); await load(); });
  // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  const push = () => act("push", async () => { const r = await xeroCall<{ sent: number; status: string }>({ action: "push", from, to }); setNotice(`Sent ${r.sent} draft timesheet${r.sent === 1 ? "" : "s"} to Xero.`); await load(); });

  if (error && !s) return <p role="alert" className="mb-6 text-sm text-foreground-950">{error}</p>;
  // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value.
  if (!s) return <div className="mb-6"><LoadingState variant="list" rows={4} label="Loading the Xero link" /></div>;
  // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): the Xero connection is usable once signed in; no configurable value.
  const connected = s.connection?.status === "connected" || Boolean(s.syncedAt && s.connection?.status !== "disabled" && s.connection?.status !== "error");
  const unmatched = s.staff.filter((x) => !x.xeroEmployeeId).length;
  const usedIds = new Set(s.staff.map((x) => x.xeroEmployeeId).filter(Boolean));
  const ready = connected && s.earningsRateId && hours?.source && hours.rows.length;

  return (
    <div className="mb-8"><div className="space-y-6" data-testid="xero-link">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div><h2 className="font-heading text-lg font-bold text-foreground-950">Xero Payroll AU</h2>
          <p className="text-sm text-foreground-600">{s.tenantName ? <>Organisation <b>{s.tenantName}</b> · last read from Xero {day(s.syncedAt)}</> : "Connect Xero, then read your employees and pay items."}</p></div>
        <div className="flex flex-wrap items-center gap-2">
          {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value. */}
          <span className={`${PILL} ${connected ? "bg-background-200 text-foreground-800" : "bg-background-200 text-foreground-950"}`}>{connected ? "Connected" : s.connection?.status === "error" ? "Reconnect needed" : "Not connected"}</span>
          <Link to="/admin/integrations/settings" className="rounded-md border border-background-300 px-3 py-1.5 text-sm font-semibold">{connected ? "Manage connection" : "Connect Xero"}</Link>
          <Button size="sm" variant="outline" disabled={!!busy} onClick={() => void sync()}>{busy === "sync" ? "Reading…" : "Refresh from Xero"}</Button>
        </div>
      </div>
      {error ? <p role="alert" className="rounded-md bg-background-100 px-3 py-2 text-sm text-foreground-950">{error}</p> : null}
      {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value. */}
      <Saved text={notice} onDone={() => setNotice("")} />

      <div className="grid gap-4 md:grid-cols-2">
        {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value. */}
        <label className="text-sm font-semibold">Pay item for worked hours
          <SearchableSelect className={SELECT} value={s.earningsRateId ?? ""} disabled={!s.rates.length || !!busy}
            onChange={(e) => void act("rate", async () => setS(await xeroSettingsSave({ earningsRateId: e.target.value || null, payrollCalendarId: s.payrollCalendarId })))}>
            <option value="">{s.rates.length ? "Choose…" : "Refresh from Xero first"}</option>{s.rates.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}</SearchableSelect></label>
        <label className="text-sm font-semibold">Payroll calendar
          <SearchableSelect className={SELECT} value={s.payrollCalendarId ?? ""} disabled={!s.calendars.length || !!busy}
            onChange={(e) => void act("cal", async () => setS(await xeroSettingsSave({ earningsRateId: s.earningsRateId, payrollCalendarId: e.target.value || null })))}>
            <option value="">{s.calendars.length ? "Choose…" : "Refresh from Xero first"}</option>{s.calendars.map((c) => <option key={c.id} value={c.id}>{c.name} ({c.type.toLowerCase()})</option>)}</SearchableSelect></label>
      </div>

      <section>
        <h3 className="text-sm font-semibold text-foreground-950">Staff ↔ Xero employee {unmatched ? <span className={`${PILL} ml-1 bg-background-200 text-foreground-950`}>{unmatched} not matched</span> : null}</h3>
        {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value. */}
        <p className="text-xs text-foreground-600">Staff with the same e-mail in Xero are matched automatically when you refresh. Hours of unmatched staff are not sent.</p>
        <div className="mt-2 max-h-80 overflow-y-auto border-y border-background-200">
          <table className="w-full table-fixed text-sm"><tbody className="divide-y divide-background-200">
            {s.staff.map((p) => <tr key={p.profileId} className="transition-colors duration-150 hover:bg-background-100">
              <td className="px-3 py-2"><p className="truncate font-semibold">{showName(p.name)}</p><p className="truncate text-xs text-foreground-600" title={p.email ?? undefined}>{p.email}</p></td>
              <td className="px-3 py-2"><SearchableSelect aria-label={`Xero employee for ${p.name}`} className="w-full rounded-md border border-background-300 bg-background-50 px-2 py-1.5 text-sm" disabled={!s.employees.length || !!busy}
                value={p.xeroEmployeeId ?? ""} onChange={(e) => void act("map", async () => setS(await xeroMap(p.profileId, e.target.value || null)))}>
                <option value="">{s.employees.length ? "Not matched" : "Refresh from Xero first"}</option>
                {s.employees.filter((x) => x.id === p.xeroEmployeeId || !usedIds.has(x.id)).map((x) => <option key={x.id} value={x.id}>{x.name}{x.email ? ` · ${x.email}` : ""}</option>)}
              </SearchableSelect></td>
              <td className="w-8 px-2 text-center">{p.xeroEmployeeId ? <i className="ri-check-line text-foreground-800" aria-label="Matched" /> : <i className="ri-error-warning-line text-foreground-950" aria-label="Not matched" />}</td>
            </tr>)}
            {!s.staff.length ? <tr><td className="px-3 py-3 text-foreground-600">No active staff.</td></tr> : null}
          </tbody></table>
        </div>
      </section>

      <section>
        {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value. */}
        <h3 className="text-sm font-semibold text-foreground-950">Send hours to Xero</h3>
        <div className="mt-2 flex flex-wrap items-end gap-3">
          <label className="text-xs font-semibold">From<DatePicker type="date" className={SELECT} value={from} max={to} onChange={(e) => e.target.value && setFrom(e.target.value)} /></label>
          <label className="text-xs font-semibold">To<DatePicker type="date" className={SELECT} value={to} min={from} onChange={(e) => e.target.value && setTo(e.target.value)} /></label>
          {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value. */}
          <p className="pb-2 text-sm">Hours from: <b>{hours?.sourceLabel ?? "—"}</b></p>
          <Button className="ml-auto" disabled={!ready || !!busy} onClick={() => void push()}>{busy === "push" ? "Sending…" : "Send to Xero (draft timesheets)"}</Button>
        </div>
        {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): nothing is sent until the owner sets where the hours come from; no configurable value. */}
        {!hours?.source ? <p className="mt-2 rounded-md bg-background-100 px-3 py-2 text-xs text-foreground-700">Which hours go to Xero is not set up yet. Once it is, they show here per staff member and are sent as draft timesheets for payroll to approve in Xero.</p> : null}
      </section>

      {s.pushes.length ? <section><h3 className="text-sm font-semibold text-foreground-950">Sent to Xero</h3>
        <ul className="mt-1 divide-y divide-background-200 text-sm">{s.pushes.map((x) => <li key={x.id} className="flex flex-wrap justify-between gap-2 py-1.5">
          <span>{day(x.from)} – {day(x.to)} · {x.timesheets} timesheet{x.timesheets === 1 ? "" : "s"}</span>
          {/* // rule-policy: technical xero-link 2026-12-06 owner (XERO-LINK): Xero Payroll AU link plumbing; which hours go to Xero is not decided yet; no configurable value. */}
          <span className={`${PILL} ${x.status === "sent" ? "bg-background-200 text-foreground-800" : x.status === "partial" ? "bg-background-200 text-foreground-950" : "bg-background-200 text-foreground-950"}`}>{x.status}</span></li>)}</ul></section> : null}
    </div></div>
  );
}
