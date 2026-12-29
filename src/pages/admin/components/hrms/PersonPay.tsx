// PAYROLL-ONE-PLACE (owner 2026-12-29): what one person has in a pay period: the hours per day, the leave, what does not go to Xero and why, and the one thing to put right.
// rule-policy: technical payroll-one-place 2026-12-29 owner (PAYROLL-ONE-PLACE): screen only; what is sent and why not comes from the database; no configurable value.
import HrDrawer from "@/components/hr/HrDrawer";
import HrTable from "@/components/hr/HrTable";
import { Badge, HEAD, Message } from "@/components/hr/HrUi";
import { Button } from "@/pages/admin/components/ui";
import type { PayPeriod, XeroHoursPerson } from "@/lib/hrmsApi";
import { fmtDate, fmtRange, hoursLabel } from "@/lib/hrTime";
import { showName } from "@/lib/personName";
import { HOURS_STATE, LEAVE_STATE } from "./xeroText";

export default function PersonPay({ person: p, period, onClose, onFix }: { person: XeroHoursPerson; period: PayPeriod; onClose: () => void; onFix: () => void }) {
  return <HrDrawer title={showName(p.name)} subtitle={`${p.email ? `${p.email} · ` : ""}${fmtRange(period.startDate, period.endDate)}`} status={<Badge tone={HOURS_STATE[p.state].tone}>{HOURS_STATE[p.state].label}</Badge>} width="form" onClose={onClose} testId="person-pay"
    footer={p.fix === "payroll" || p.fix === "setup" ? <Button onClick={onFix} data-testid="person-pay-fix">{p.fix === "setup" ? "Open Payroll setup" : "Open their payroll form"}</Button> : undefined}>
    <div className="space-y-5">
      {p.reason ? <Message title={`${p.reason}.`} testId="person-pay-reason" /> : null}
      {p.warnings.length ? <Message title={`${p.warnings[0].label}.`} testId="person-pay-warnings">{p.warnings.slice(1).map((w) => `${w.label}.`).join(" ")}</Message> : null}
      <section><h3 className={HEAD}>Hours</h3>{p.time.reason && p.time.reason !== p.reason ? <p className="mt-0.5 text-sm text-foreground-600">{p.time.reason}.</p> : null}
        <div className="mt-2"><HrTable rows={p.days} rowKey={(d) => d.date} empty="No hours" columns={[{ key: "date", label: "Date", cell: (d) => fmtDate(d.date) }, { key: "ordinary", label: "Ordinary", num: true, cell: (d) => hoursLabel(d.ordinary) }, { key: "overtime", label: "Overtime", num: true, cell: (d) => hoursLabel(d.overtime) }, { key: "holiday", label: "Public holiday", num: true, cell: (d) => hoursLabel(d.holiday) }]} /></div></section>
      {p.leave.length ? <section data-testid="person-pay-leave"><h3 className={HEAD}>Leave</h3><ul className="mt-1 divide-y divide-background-200 text-sm">{p.leave.map((l) => <li key={l.requestId} className="flex flex-wrap items-start justify-between gap-2 py-2">
        <span className="min-w-0 flex-1 basis-48">{l.type}, {fmtRange(l.from, l.to)}: {hoursLabel(l.hours)}{Number(l.allHours) !== Number(l.hours) ? ` in this period, ${hoursLabel(l.allHours)} altogether` : ""}{l.reason && l.state !== "sent" ? <span className="block break-words text-xs text-foreground-600">{l.reason}.</span> : null}</span>
        <Badge tone={LEAVE_STATE[l.state].tone}>{LEAVE_STATE[l.state].label}</Badge></li>)}</ul></section> : null}
      {p.notSent.length ? <section data-testid="person-pay-not-sent"><h3 className={HEAD}>Not sent</h3><ul className="mt-1 divide-y divide-background-200 text-sm">{p.notSent.map((o) => <li key={`${o.item}.${o.reason}`} className="flex justify-between gap-3 py-2"><span className="min-w-0">{o.item}<span className="block text-xs text-foreground-600">{o.reason}.</span></span><span className="shrink-0 tabular-nums">{hoursLabel(o.hours)}</span></li>)}</ul></section> : null}
    </div></HrDrawer>;
}
