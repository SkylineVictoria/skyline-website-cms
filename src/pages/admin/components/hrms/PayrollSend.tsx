// PAYROLL-ONE-PLACE (owner 2026-12-29): the summary before the hours are approved and sent, then the sending itself, twenty people at a time and at Xero's pace.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; who is approved, what is sent and what Xero has is decided on the server (fixedRules.ts); no configurable value.
import { useEffect, useRef, useState } from "react";
import HrDrawer from "@/components/hr/HrDrawer";
import HrTable from "@/components/hr/HrTable";
import { ALERT, Fold, HEAD, Message, NOTICE } from "@/components/hr/HrUi";
import { Button } from "@/pages/admin/components/ui";
import { xeroCall, type XeroHours, type XeroHoursPerson } from "@/lib/hrmsApi";
import { fmtRange, hoursLabel } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { DemoTick } from "./DemoTick";

interface Sent { sent: number; failed: number; waiting?: string[]; more?: boolean; again?: string[]; waitSeconds?: number; hours: XeroHours }
const names = (list: { name: string }[]) => list.map((p) => showName(p.name)).join(", ");
const people = (n: number) => `${n} ${n === 1 ? "person" : "people"}`;
const timeOf = (p: XeroHoursPerson) => (p.payBasis === "salary" ? 0 : Number(p.ordinary) + Number(p.overtime) + Number(p.holiday));
const leaveGoing = (p: XeroHoursPerson) => p.leave.filter((l) => ["ready", "failed"].includes(l.state));

export default function PayrollSend({ hours: h, ids, onClose, onDone }: { hours: XeroHours; ids: string[]; onClose: () => void; onDone: (text: string, hours: XeroHours) => void }) {
  const [ok, setOk] = useState(false), [busy, setBusy] = useState(false), [step, setStep] = useState(""), [error, setError] = useState(""), live = useRef(true);
  useEffect(() => { live.current = true; return () => { live.current = false; }; }, []);
  const going = h.staff.filter((p) => ids.includes(p.profileId) && ["ready", "failed"].includes(p.state)), waiting = h.staff.filter((p) => p.state === "waiting"), stopped = h.staff.filter((p) => ["blocked", "check"].includes(p.state));
  // rule-policy: technical payroll-tfn-required 2026-12-29 owner (PAYROLL-ADDRESS-TFN): which warnings the summary names; the database decides them; no configurable value.
  const total = going.reduce((n, p) => n + timeOf(p), 0), away = going.filter((p) => leaveGoing(p).length), mine = going.filter((p) => p.approvedByYou), dropped = going.flatMap((p) => p.notSent.map((o) => ({ ...o, name: p.name })));
  const warned = [...new Set(going.flatMap((p) => p.warnings.map((w) => w.label)))].map((label) => [label, going.filter((p) => p.warnings.some((w) => w.label === label))] as const), know = (waiting.length ? 1 : 0) + (mine.length ? 1 : 0) + warned.length;
  const tick = h.isDemo && going.some((p) => !p.demoOk), why = tick && !ok ? "Tick the Demo Company box first" : going.length ? "" : "Nobody is ready any more";
  const send = async () => {
    setBusy(true); setError(""); setStep(`Sending ${people(going.length)}…`);
    try {
      let r = await xeroCall<Sent>({ action: "push", periodId: h.period.id, profileIds: ids, confirmDemo: ok }); const others = r.waiting ?? [];
      // Xero takes a limited number of requests a minute: the rest follows by itself
      for (let i = 0; i < 40 && live.current && (r.more || (r.again?.length && r.waitSeconds)); i++) {
        const left = r.hours.staff.filter((p) => ids.includes(p.profileId) && ["ready", "failed"].includes(p.state)).length;
        if (r.again?.length) { const s = Math.min(90, Math.max(1, r.waitSeconds ?? 1)); setStep(`Xero asks us to wait ${s} seconds. ${people(left)} to go…`); await new Promise((f) => window.setTimeout(f, s * 1000)); }
        if (!live.current) return;
        setStep(`${people(left)} to go…`);
        r = await xeroCall<Sent>({ action: "push", periodId: h.period.id, profileIds: r.again?.length ? [...new Set([...r.again, ...r.hours.staff.filter((p) => ids.includes(p.profileId) && p.state === "ready").map((p) => p.profileId)])] : ids });
      }
      const of = (state: XeroHoursPerson["state"]) => r.hours.staff.filter((p) => ids.includes(p.profileId) && p.state === state).length, done = of("done"), failed = of("failed");
      onDone([done ? `${people(done)} sent and approved in Xero.` : "", failed ? `${people(failed)} not sent: the reason is beside each name.` : "", others.length ? `${others.map(showName).join(", ")}: waits for another Admin.` : ""].filter(Boolean).join(" ") || "There was nothing left to send.", r.hours);
    } catch (e) { if (live.current) setError(e instanceof Error ? e.message : "Something went wrong."); }
    finally { if (live.current) { setBusy(false); setStep(""); } }
  };
  return <HrDrawer title="Approve and send to Xero" subtitle={`${h.period.scheduleName ?? ""} ${fmtRange(h.period.startDate, h.period.endDate)}`} busy={busy} guard={false} onClose={onClose} testId="payroll-send-drawer"
    footer={<><Button variant="outline" disabled={busy} onClick={onClose}>Cancel</Button><Button disabled={busy || !!why} title={why || undefined} onClick={() => void send()} data-testid="payroll-send-now">{busy ? "Sending…" : "Approve and send"}</Button></>}>
    <div className="space-y-4">
      <p className="text-base font-semibold text-foreground-950" data-testid="payroll-send-total">{people(going.length)}, {hoursLabel(total)}{away.length ? `, ${away.length} on leave` : ""}</p>
      <p className="text-sm text-foreground-700">To <b>{h.tenantName}</b>. {h.period.status === "open" ? "The hours are approved and the period is locked first. " : ""}Then the timesheets and the leave go to Xero and are approved there. Nobody is paid yet.</p>
      {tick ? <DemoTick checked={ok} onChange={setOk} /> : null}
      {step ? <p role="status" className={NOTICE} data-testid="payroll-send-step">{step}</p> : null}
      {error ? <p role="alert" className={ALERT} data-testid="payroll-send-error">{error}</p> : null}
      {know ? <Fold label={`${know} ${know === 1 ? "thing" : "things"} to know`} testId="payroll-send-know"><div className="space-y-2">
        {waiting.length ? <Message title="Nobody approves their own hours." testId="payroll-send-own">{names(waiting)}: another Admin sends them from this page.</Message> : null}
        {mine.length ? <Message title="You also approved these hours." testId="payroll-send-mine">{names(mine)}. It is better when a second person looks at them.</Message> : null}
        {warned.map(([label, people]) => <Message key={label} title={`${label}.`} testId={/super/i.test(label) ? "payroll-send-super" : /tax file/i.test(label) ? "payroll-send-tfn" : "payroll-send-warning"}>{names(people)}. The pay run still works, and payroll must put it right.</Message>)}</div></Fold> : null}
      <HrTable rows={going} rowKey={(p) => p.profileId} rowTestId={(p) => `payroll-going-${p.profileId}`} columns={[
        { key: "name", label: "Person", cell: (p) => <span className="font-semibold">{showName(p.name)}</span> },
        { key: "time", label: "Timesheet", num: true, cell: (p) => (timeOf(p) ? hoursLabel(timeOf(p)) : p.payBasis === "salary" ? "Salary" : "–") },
        { key: "leave", label: "Leave", num: true, cell: (p) => (leaveGoing(p).length ? hoursLabel(leaveGoing(p).reduce((n, l) => n + Number(l.hours), 0)) : "–") }]} />
      {stopped.length ? <section data-testid="payroll-send-stopped"><h3 className={HEAD}>Not sent now</h3><ul className="mt-1 divide-y divide-background-200 text-sm">{stopped.map((p) => <li key={p.profileId} className="py-1.5"><b>{showName(p.name)}</b>: {p.reason}.</li>)}</ul></section> : null}
      {dropped.length ? <section data-testid="payroll-send-dropped"><h3 className={HEAD}>Hours that are not sent</h3><ul className="mt-1 divide-y divide-background-200 text-sm">{dropped.map((o) => <li key={`${o.name}.${o.item}.${o.reason}`} className="flex justify-between gap-3 py-1.5"><span>{showName(o.name)}: {o.item}. {o.reason}.</span><span className="shrink-0 tabular-nums">{hoursLabel(o.hours)}</span></li>)}</ul></section> : null}
    </div></HrDrawer>;
}
