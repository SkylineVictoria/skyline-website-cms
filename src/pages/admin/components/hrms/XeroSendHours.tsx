// XERO-EMPLOYEE-EXCHANGE (owner 2026-12-28): the approved hours of a locked pay period to Xero, as draft timesheets for payroll to approve there.
// rule-policy: technical xero-employee-exchange 2026-12-28 owner (XERO-EMPLOYEE-EXCHANGE): screen only; what may be sent is decided on the server (fixedRules.ts); no configurable value.
import { useCallback, useEffect, useRef, useState } from "react";
import HrDrawer from "@/components/hr/HrDrawer";
import HrTable from "@/components/hr/HrTable";
import { ALERT, Badge, NOTICE, Saved } from "@/components/hr/HrUi";
import LoadingState from "@/components/ui/LoadingState";
import { Button } from "@/pages/admin/components/ui";
import { useDataChanged } from "@/lib/liveData";
import { xeroCall, xeroHours, type XeroHours, type XeroHoursPerson } from "@/lib/hrmsApi";
import { fmtDate, fmtRange, hoursLabel } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { DemoTick } from "./XeroPeopleDrawers";
import { HOURS_STATE } from "./xeroText";

const messageOf = (e: unknown) => (e instanceof Error ? e.message : "Something went wrong.");
const sum = (rows: XeroHoursPerson[], key: "ordinary" | "overtime") => rows.reduce((n, r) => n + Number(r[key]), 0);
/** Leave and public holidays of a person, added up by kind. */
const otherText = (p: XeroHoursPerson) => Object.entries(p.other.reduce<Record<string, number>>((all, o) => ({ ...all, [o.item]: (all[o.item] ?? 0) + Number(o.hours) }), {})).map(([item, h]) => `${item} ${hoursLabel(h)}`).join(", ");

export default function XeroSendHours({ periodId }: { periodId: string }) {
  const [h, setH] = useState<XeroHours | null>(null), [error, setError] = useState(""), [notice, setNotice] = useState(""), [busy, setBusy] = useState("");
  const [sending, setSending] = useState<string[] | null>(null), [person, setPerson] = useState(""), [ok, setOk] = useState(false);
  const now = useRef(periodId); now.current = periodId;
  const load = useCallback(async () => { try { const r = await xeroHours(periodId); if (now.current === periodId) setH(r); } catch (e) { if (now.current === periodId) setError(messageOf(e)); } }, [periodId]);
  useEffect(() => { setH(null); setError(""); setSending(null); setPerson(""); void load(); }, [load]);
  useDataChanged(load); // LIVE-DATA: reload when data changes

  if (!h) return error ? <p role="alert" className={ALERT}>{error}</p> : <LoadingState variant="table" rows={3} label="Loading the hours" />;
  const ready = h.staff.filter((p) => p.state === "ready" || p.state === "failed"), failed = h.staff.filter((p) => p.state === "failed");
  const stopped = h.block.length > 0, other = h.staff.filter((p) => p.other.length);
  const run = async (key: string, fn: () => Promise<void>) => { setBusy(key); setError(""); setNotice(""); try { await fn(); } catch (e) { setError(messageOf(e)); await load(); } finally { setBusy(""); } };
  const check = () => run("check", async () => { const r = await xeroCall<{ hours: XeroHours }>({ action: "preview", periodId }); setH(r.hours); setNotice("Checked with Xero."); });
  // Xero is read again before the preview opens, so what is already there is never sent twice.
  const preview = (ids: string[] | null) => run("check", async () => {
    const r = await xeroCall<{ hours: XeroHours }>({ action: "preview", periodId }); setH(r.hours); setOk(false);
    const can = r.hours.staff.filter((p) => (p.state === "ready" || p.state === "failed") && (!ids || ids.includes(p.profileId)));
    if (!r.hours.block.length && can.length) setSending(can.map((p) => p.profileId)); else if (!r.hours.block.length) setNotice("There is nothing left to send.");
  });
  const send = () => run("send", async () => {
    const r = await xeroCall<{ sent: number; failed: number; final: boolean; hours: XeroHours }>({ action: "push", periodId, profileIds: sending ?? [], confirmDemo: ok });
    setH(r.hours); setSending(null);
    setNotice(`${r.sent} draft timesheet${r.sent === 1 ? "" : "s"} sent to Xero.${r.failed ? ` ${r.failed} not sent: see each person below.` : ""}${r.final ? " The period is now final." : ""}`);
  });
  const going = h.staff.filter((p) => sending?.includes(p.profileId)), one = h.staff.find((p) => p.profileId === person);
  const why = h.isDemo && !ok ? "Tick the Demo Company box first." : "";
  return <section className="mt-4 space-y-3" data-testid="xero-send">
    <div className="flex flex-wrap items-center justify-between gap-2">
      <div className="min-w-0"><h3 className="text-sm font-semibold text-foreground-950">Send to Xero as draft timesheets</h3>
        <p className="text-sm text-foreground-600">Payroll approves them in Xero. Only hourly paid staff get a timesheet.</p></div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" variant="outline" disabled={!!busy || h.period.status === "open"} onClick={() => void check()} data-testid="xero-check">{busy === "check" ? "Checking…" : "Check Xero"}</Button>
        {failed.length && failed.length < ready.length ? <Button size="sm" variant="outline" disabled={!!busy || stopped} onClick={() => void preview(failed.map((p) => p.profileId))} data-testid="xero-retry">Retry not sent ({failed.length})</Button> : null}
        <Button size="sm" disabled={!!busy || stopped || !ready.length} onClick={() => void preview(null)} data-testid="xero-send-open">{failed.length && failed.length === ready.length ? `Retry not sent (${failed.length})` : `Preview and send (${ready.length})`}</Button>
      </div></div>
    {error && !sending ? <p role="alert" className={ALERT} data-testid="xero-send-error">{error}</p> : null}
    <Saved text={notice} onDone={() => setNotice("")} testId="xero-send-notice" />
    {stopped ? <ul className={`${NOTICE} space-y-1`} data-testid="xero-block">{h.block.map((b) => <li key={b}>{b}</li>)}</ul> : null}
    <HrTable rows={h.staff} rowKey={(p) => p.profileId} rowTestId={(p) => `xero-hours-${p.profileId}`} onOpen={(p) => setPerson(p.profileId)} minWidth={52} empty="No employee is on this pay schedule" columns={[
      { key: "name", label: "Staff", width: "w-[24%]", sort: (p) => showName(p.name), cell: (p) => <button type="button" className="text-left font-semibold hover:underline" onClick={() => setPerson(p.profileId)}>{showName(p.name)}</button> },
      { key: "ordinary", label: "Ordinary", num: true, width: "w-[12%]", sort: (p) => Number(p.ordinary), cell: (p) => (p.state === "salary" ? "—" : hoursLabel(p.ordinary)) },
      { key: "overtime", label: "Overtime", num: true, width: "w-[12%]", sort: (p) => Number(p.overtime), cell: (p) => (p.state === "salary" ? "—" : hoursLabel(p.overtime)) },
      { key: "other", label: "Handle in Xero", width: "w-[22%]", cell: (p) => otherText(p) || "—" },
      { key: "state", label: "Xero", sort: (p) => p.state, testId: (p) => `xero-hours-state-${p.profileId}`, cell: (p) => <><Badge tone={HOURS_STATE[p.state].tone}>{HOURS_STATE[p.state].label}</Badge>{p.reason ? <span className="mt-0.5 block break-words text-xs text-foreground-600">{p.reason}</span> : null}</> },
    ]} />
    {other.length ? <p className="text-sm text-foreground-700" data-testid="xero-other">Leave and public holiday hours are not sent. Enter or check them in Xero.</p> : null}

    {sending ? <HrDrawer title="Send draft timesheets" subtitle={`${h.period.scheduleName ?? ""} ${fmtRange(h.period.startDate, h.period.endDate)}`} onClose={() => setSending(null)} busy={busy === "send"} testId="xero-send-drawer"
      footer={<><Button variant="outline" disabled={!!busy} onClick={() => setSending(null)}>Cancel</Button><Button disabled={!!busy || !!why} title={why} onClick={() => void send()} data-testid="xero-send-now">{busy === "send" ? "Sending…" : `Send ${going.length} draft${going.length === 1 ? "" : "s"} to Xero`}</Button></>}>
      <div className="space-y-4">
        <p className="text-sm text-foreground-700">To <b>{h.tenantName}</b>. Drafts only: payroll approves them in Xero.{h.isDemo ? "" : " When everybody is in Xero, the period becomes final here."}</p>
        {h.isDemo ? <DemoTick checked={ok} onChange={setOk} /> : null}
        {error ? <p role="alert" className={ALERT}>{error}</p> : null}
        <HrTable rows={going} rowKey={(p) => p.profileId} rowTestId={(p) => `xero-going-${p.profileId}`} columns={[
          { key: "name", label: "Staff", cell: (p) => <span className="font-semibold">{showName(p.name)}</span> },
          { key: "ordinary", label: "Ordinary", num: true, cell: (p) => hoursLabel(p.ordinary) }, { key: "overtime", label: "Overtime", num: true, cell: (p) => hoursLabel(p.overtime) },
          { key: "total", label: "Total", num: true, cell: (p) => <b>{hoursLabel(Number(p.ordinary) + Number(p.overtime))}</b> }]} />
        <p className="text-sm" data-testid="xero-send-total">Total: <b>{hoursLabel(sum(going, "ordinary") + sum(going, "overtime"))}</b> for {going.length} {going.length === 1 ? "person" : "people"}.</p>
      </div></HrDrawer> : null}
    {one ? <HrDrawer title={showName(one.name)} subtitle={fmtRange(h.period.startDate, h.period.endDate)} status={<Badge tone={HOURS_STATE[one.state].tone}>{HOURS_STATE[one.state].label}</Badge>} width="form" onClose={() => setPerson("")} testId="xero-person-hours">
      <div className="space-y-4">{one.reason ? <p className="text-sm text-foreground-700">{one.reason}</p> : null}
        <HrTable rows={one.days} rowKey={(d) => d.date} empty="No worked hours" columns={[{ key: "date", label: "Date", cell: (d) => fmtDate(d.date) }, { key: "ordinary", label: "Ordinary", num: true, cell: (d) => hoursLabel(d.ordinary) }, { key: "overtime", label: "Overtime", num: true, cell: (d) => hoursLabel(d.overtime) }]} />
        {one.other.length ? <div><h3 className="text-sm font-semibold">Not sent: handle in Xero</h3><ul className="mt-1 divide-y divide-background-200 text-sm">{one.other.map((o) => <li key={`${o.date}.${o.item}`} className="flex justify-between gap-3 py-1.5"><span>{fmtDate(o.date)} · {o.item}</span><span className="tabular-nums">{hoursLabel(o.hours)}</span></li>)}</ul></div> : null}
      </div></HrDrawer> : null}
  </section>;
}
